import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {startServer,sleep} from './test-helpers.js';
import {createPlayRotation} from './play-rotation.js';

// A Flip table that has not opened its discard round stays playable and cannot resolve.
const HELD_OPENING='9999-12-31T00:00:00.000Z';

/** Publish the calendar while startup is held and switch it off, so no real :00/:30 event joins the test. */
function publishDisabledCalendar(db){
 createPlayRotation(db,{
  createBot:()=>{throw Error('calendar publication must not create bots');},
  registerBot:()=>{throw Error('calendar publication must not register bots');},
 }).publish(Date.now());
 db.prepare("UPDATE tournaments SET enabled=0 WHERE id LIKE 'play-rotation-%' AND id NOT LIKE 'play-rotation-cover-%'").run();
}

test('a paid guest joins an open future flight after twelve bots start genuine gap coverage',async()=>{
 const hold=join(tmpdir(),`rotation-guest-flight-${process.pid}-${Date.now()}`);
 const env={DANGG_PLAY_ROTATION:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100',GGPOKER_TOURNEY_STARTUP_GRACE_MS:'100',GGPOKER_TOURNEY_STARTUP_HOLD_FILE:hold,NODE_OPTIONS:'--require='+JSON.stringify(fileURLToPath(new URL('./fixtures/flip-integration-clock.cjs',import.meta.url)))};
 let srv=await startServer({env});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout=5000');
 try{
  // Keep the long disposable lifecycle isolated from the real half-hour cadence.
  publishDisabledCalendar(db);
  // The first tables can finish in one round, and a finished flight rightly gets a cover of
  // its own. Hold them open from the moment they are dealt, until the storm check is done.
  db.exec(`CREATE TRIGGER hold_flip_tables AFTER INSERT ON flip_sessions WHEN NEW.state='discard'
   BEGIN UPDATE flip_sessions SET discard_opens_at='${HELD_OPENING}' WHERE id=NEW.id; END`);
  fs.writeFileSync(hold,'released\n');
  let cover;
  for(let n=0;n<50&&!cover;n++){
   cover=db.prepare("SELECT * FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND status='running'").get();
   if(!cover)await sleep(100);
  }
  assert.ok(cover,'the scheduler starts one off-cadence coverage event');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(cover.id).n,12);
  const botLedger=db.prepare("SELECT kind,COUNT(*) n,SUM(amount) amount FROM transactions WHERE tournament_id=? AND kind IN ('bot_entry_grant','tourney_buyin') GROUP BY kind ORDER BY kind").all(cover.id).map(r=>({...r}));
  assert.deepEqual(botLedger,[
   {kind:'bot_entry_grant',n:12,amount:1200},
   {kind:'tourney_buyin',n:12,amount:-1200},
  ],'sponsored bots receive and spend exactly the same Play Money');
  const guest=await srv.post('/api/auth/guest',{body:{}});assert.equal(guest.status,200);
  const before=guest.data.user.balance;
  const flights=(await srv.get(`/api/tournaments/${cover.id}/flip-flights`,{token:guest.data.token})).data.flights;
  const flight=flights.find(f=>f.open&&f.flight>=3);assert.ok(flight,'a future public flight remains open');
  const bought=await srv.post(`/api/tournaments/${cover.id}/register`,{token:guest.data.token,body:{flight:flight.flight,stacks:5}});
  assert.equal(bought.status,200,JSON.stringify(bought.data));
  assert.equal((await srv.get('/api/me',{token:guest.data.token})).data.user.balance,before-50000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND flight=? AND status='paid'").get(cover.id,guest.data.user.id,flight.flight).n,5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE tournament_id=? AND user_id=? AND kind='tourney_buyin'").get(cover.id,guest.data.user.id).n,5);
  assert.equal(db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=? AND user_id=?").get(cover.id,guest.data.user.id).n,-500);
  db.prepare('UPDATE users SET is_admin=1 WHERE id=?').run(guest.data.user.id);
  const edited=await srv.post('/api/admin/tournaments',{token:await srv.login('admin','admin123'),body:{id:cover.id,name:'Changed',delete:true}});
  assert.equal(edited.status,409,'managed rotation history cannot be edited or deleted');
  assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(cover.id).status,'running');
  const tableStates=()=>db.prepare('SELECT s.state FROM flip_sessions s JOIN flip_event_tables f ON f.session=s.id WHERE f.event=?').all(cover.id).map(r=>r.state);
  for(let n=0;n<50&&!tableStates().length;n++)await sleep(100);
  await sleep(350);
  const held=tableStates();
  assert.ok(held.length&&held.every(state=>state==='discard'),'the first flight is still being played: '+held);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%'").get().n,1,'an active Flip state prevents an event storm');
  // Admission above is a normal paid guest flow. Mark only this disposable fixture
  // as scheduled after purchase so the existing bot actor can drive every Go hand.
  db.prepare('INSERT INTO play_rotation_bots(position,user_id) VALUES(999,?)').run(guest.data.user.id);
  const past=new Date(Date.now()-61*60_000).toISOString();
  db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(past,cover.id);
  db.prepare('UPDATE play_rotation_slots SET start_at=? WHERE id=?').run(past,cover.id);
  // From here the loop below opens and closes each round itself.
  db.exec('DROP TRIGGER hold_flip_tables');
  for(let n=0;n<600&&db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(cover.id)?.stage!=='go';n++){
   db.prepare("UPDATE flip_sessions SET deadline=datetime('now','-1 second'),discard_opens_at=CASE WHEN discard_opens_at IS NULL THEN NULL ELSE datetime('now','-1 second') END WHERE state='discard'").run();
   await sleep(100);
  }
  assert.equal(db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(cover.id)?.stage,'go');
  // HTTP200 can carry a safe mid-hand refusal. Wait for an accepted
  // between-hand advance instead of silently leaving this fixture at level1.
  let advanced;
  for(let n=0;n<600;n++){
   const response=await srv.post(`/api/admin/tournaments/${cover.id}/level`,{token:guest.data.token,body:{delta:20}});
   assert.equal(response.status,200);
   advanced=response.data;
   if(advanced.ok)break;
   assert.equal(advanced.reason,'hand in progress',JSON.stringify(advanced));
   await sleep(100);
  }
  assert.equal(advanced?.ok,true,JSON.stringify(advanced));
  assert.ok(advanced.level>=21,'the accepted advance accelerates the disposable fixture');
  // A random deal count is not a clock. Allow a progressing Go final to finish,
  // but fail if the table stops saving hands or exceeds the overall time limit.
  const finalProgress=db.prepare("SELECT t.status,(SELECT COUNT(*) FROM hands h WHERE h.tournament_id=t.id AND h.table_id=?) AS hands FROM tournaments t WHERE t.id=?");
  let previous=-1, lastHandAt=Date.now();
  const hardStop=lastHandAt+6*60000;
  while(Date.now()<hardStop && Date.now()-lastHandAt<90000){
   const {status,hands}=finalProgress.get('tourney-'+cover.id,cover.id);
   if(status==='completed')break;
   if(hands>previous){previous=hands;lastHandAt=Date.now();}
   await sleep(250);
  }
  const saved=db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(cover.id)?.state;
  const snapshot=saved?JSON.parse(saved):null;
  const lifecycle={status:db.prepare('SELECT status FROM tournaments WHERE id=?').get(cover.id).status,stage:db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(cover.id)?.stage,
   sessions:db.prepare("SELECT state,COUNT(*) n FROM flip_sessions GROUP BY state").all().map(r=>({...r})),flights:db.prepare('SELECT COUNT(*) n FROM flip_event_tables WHERE event=?').get(cover.id).n,
   hands:db.prepare('SELECT COUNT(*) n FROM hands WHERE tournament_id=?').get(cover.id).n,winner:snapshot?.winner,roomFlights:snapshot?.flights?.length};
  assert.equal(lifecycle.status,'completed',JSON.stringify(lifecycle));
  const hands=db.prepare('SELECT COUNT(*) n FROM hands WHERE tournament_id=?').get(cover.id).n;assert.ok(hands>0);
  const lastHand=db.prepare('SELECT hand_no,pot,result FROM hands WHERE tournament_id=? ORDER BY id DESC LIMIT 1').get(cover.id);
  assert.ok(JSON.parse(lastHand.result).winners?.length,'the retained last hand records its real pot winner');
  const boughtTotal=-db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=? AND kind='tourney_buyin'").get(cover.id).n;
  const paidTotal=db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout')").get(cover.id).n;
  assert.equal(boughtTotal,1700);assert.equal(paidTotal,boughtTotal,'wallet prizes conserve every paid entry chip');
  const evidence={hands,receipts:db.prepare('SELECT COUNT(*) n FROM transactions WHERE tournament_id=?').get(cover.id).n};
  for(let n=0;n<50&&db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND status='running'").get().n!==1;n++)await sleep(100);
  const successor=db.prepare("SELECT id FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND status='running'").get();assert.ok(successor);assert.notEqual(successor.id,cover.id);
  await srv.stop('SIGTERM');srv=await startServer({dataDir:srv.dataDir,env:{DANGG_PLAY_ROTATION:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}});
  await sleep(350);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%'").get().n,2,'restart keeps one successor instead of creating another');
  let platform;
  for(let n=0;n<50;n++){
   platform=await srv.get('/api/admin/platform',{token:guest.data.token});
   const item=platform.data?.tournaments?.items?.find(r=>r.id===successor.id);
   if(item?.tables>0)break;
   await sleep(100);
  }
  const successorRoom=platform.data?.tournaments?.items?.find(r=>r.id===successor.id);
  assert.ok(successorRoom?.tables>0,'the successor has a restored live Battle table, not only a running DB row');
  assert.deepEqual({hands:db.prepare('SELECT COUNT(*) n FROM hands WHERE tournament_id=?').get(cover.id).n,receipts:db.prepare('SELECT COUNT(*) n FROM transactions WHERE tournament_id=?').get(cover.id).n},evidence,'completed hands and receipts survive restart');
 }finally{db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});fs.rmSync(hold,{force:true});}
});

test('startup maintenance holds gap coverage until the server is explicitly released',async()=>{
 const hold=join(tmpdir(),`rotation-coverage-hold-${process.pid}`);fs.rmSync(hold,{force:true});
 const srv=await startServer({env:{DANGG_PLAY_ROTATION:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100',GGPOKER_TOURNEY_STARTUP_GRACE_MS:'100',GGPOKER_TOURNEY_STARTUP_HOLD_FILE:hold}});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  await sleep(350);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%'").get().n,0);
  fs.writeFileSync(hold,'released\n');
  for(let n=0;n<50&&db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND status='running'").get().n!==1;n++)await sleep(100);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND status='running'").get().n,1);
 }finally{db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});fs.rmSync(hold,{force:true});}
});

test('a real paid Flip waiting after restart is replaced by one funded Battle cover',async()=>{
 const hold=join(tmpdir(),`rotation-paid-wait-${process.pid}-${Date.now()}`);
 const env={DANGG_PLAY_ROTATION:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100',GGPOKER_TOURNEY_STARTUP_GRACE_MS:'100',GGPOKER_TOURNEY_STARTUP_HOLD_FILE:hold};
 let srv=await startServer({env});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');db.exec('PRAGMA busy_timeout=5000');
 try{
  // Isolate this disposable lifecycle from an actual :00/:30 boundary.
  publishDisabledCalendar(db);
  const canonical=db.prepare("SELECT id,start_at,enabled FROM tournaments WHERE id NOT LIKE 'play-rotation-cover-%' AND id LIKE 'play-rotation-%'").all();
  assert.equal(canonical.length,48,'the protected calendar is present before startup release');
  fs.writeFileSync(hold,'released\n');
  let flip;
  for(let n=0;n<50&&!flip;n++){
   flip=db.prepare("SELECT * FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND ruleset='play_flip_go' AND status='running'").get();
   if(!flip)await sleep(100);
  }
  assert.ok(flip,'the paid Flip cover starts');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(flip.id).n,12);
  assert.equal(db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=? AND kind='bot_entry_grant'").get(flip.id).n,1200);
  const guest=await srv.post('/api/auth/guest',{body:{}});assert.equal(guest.status,200);
  db.prepare('UPDATE users SET is_admin=1 WHERE id=?').run(guest.data.user.id);
  // Settle actual paid hands using the existing disposable deadline control.
  // Future-flight and Go start timestamps are never moved.
  let sessions=[];
  for(let n=0;n<300;n++){
   sessions=db.prepare('SELECT s.id,s.state FROM flip_sessions s JOIN flip_event_tables f ON f.session=s.id WHERE f.event=?').all(flip.id);
   if(sessions.length&&sessions.every(s=>s.state==='finalized'))break;
   db.prepare("UPDATE flip_sessions SET deadline=datetime('now','-1 second'),discard_opens_at=CASE WHEN discard_opens_at IS NULL THEN NULL ELSE datetime('now','-1 second') END WHERE state='discard' AND id IN (SELECT session FROM flip_event_tables WHERE event=?)").run(flip.id);
   await sleep(100);
  }
  assert.ok(sessions.length&&sessions.every(s=>s.state==='finalized'),'the paid first flight really finishes');
  for(const session of sessions){
   assert.ok(db.prepare('SELECT COUNT(*) n FROM flip_rounds WHERE session_id=?').get(session.id).n>0,'completed flight retains its played hands');
   assert.equal(db.prepare("SELECT COUNT(*) n FROM flip_players WHERE session_id=? AND state='qualified'").get(session.id).n,1);
  }
  assert.equal(db.prepare('SELECT status,start_at FROM tournaments WHERE id=?').get(flip.id).status,'running');
  assert.equal(db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(flip.id).stage,'multi');
  let battle;
  for(let n=0;n<60&&!battle;n++){
   battle=db.prepare("SELECT * FROM tournaments WHERE id LIKE 'play-rotation-cover-%' AND ruleset='play_mystery_battle' AND status='running'").get();
   if(!battle)await sleep(100);
  }
  assert.ok(battle,'a genuinely waiting paid Flip must receive a Battle cover');
  assert.deepEqual({name:battle.name,buyin:battle.buyin,fee:battle.fee},{name:'Battle Royale Anytime · Play Money',buyin:92,fee:8});
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs r JOIN play_rotation_bots b ON b.user_id=r.user_id WHERE r.tournament_id=?').get(battle.id).n,18);
  assert.equal(db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=? AND kind='bot_entry_grant'").get(battle.id).n,1800);
  assert.equal(db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=? AND kind='tourney_buyin'").get(battle.id).n,-1800);
  const requirePlayingTable=async()=>{
   let playing=[];
   for(let n=0;n<100;n++){
    const platform=await srv.get('/api/admin/platform',{token:guest.data.token});assert.equal(platform.status,200);
    playing=(platform.data.tables?.items||[]).filter(t=>t.tournamentId===battle.id&&t.players>=2&&t.hand>=1);
    if(playing.length)return platform.data;
    await sleep(100);
   }
   assert.ok(playing.length,'the Battle cover must have an occupied live table that has started a hand');
  };
  const requireStableClocks=()=>{
   assert.equal(db.prepare('SELECT start_at FROM tournaments WHERE id=?').get(flip.id).start_at,flip.start_at);
   assert.equal(db.prepare('SELECT start_at FROM play_rotation_slots WHERE id=?').get(flip.id).start_at,flip.start_at);
   for(const expected of canonical)assert.deepEqual(db.prepare('SELECT id,start_at,enabled FROM tournaments WHERE id=?').get(expected.id),expected);
  };
  await requirePlayingTable();requireStableClocks();await sleep(500);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%'").get().n,2);
  const retained=db.prepare('SELECT COUNT(*) n FROM hands WHERE tournament_id=?').get(flip.id).n;
  await srv.stop('SIGTERM');srv=await startServer({dataDir:srv.dataDir,env});
  const restored=await requirePlayingTable();await sleep(500);requireStableClocks();
  const covers=db.prepare("SELECT id,start_at FROM tournaments WHERE id LIKE 'play-rotation-cover-%' ORDER BY start_at").all();
  assert.equal(covers.length,2,JSON.stringify({reason:'restart keeps one playing Battle cover',restoredAt:restored.tournaments.items.find(t=>t.id===battle.id)?.restoredAt,covers}));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(battle.id).n,18);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM hands WHERE tournament_id=?').get(flip.id).n,retained,'paid Flip hand history survives restart');
 }finally{db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});fs.rmSync(hold,{force:true});}
});
