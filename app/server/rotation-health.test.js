import test from 'node:test';
import assert from 'node:assert/strict';
import {rotationRows} from './play-rotation.js';

test('classic Target Stack binds a funded Deepstack seat in the expanded rotation',()=>{
 const rows=rotationRows(Date.UTC(2026,11,20),{releasedFormats:'all,battle,target,pko'});
 const i=rows.findIndex(r=>r.key==='target'), source=rows[i];
 assert.equal(source.targetKey,'deepstack_nlh');
 const target=rows[i+source.targetOffset];
 assert.equal(target.key,source.targetKey);
 assert.equal(source.buyin*6,target.buyin*3);
});

test('health distinguishes flight waits, breaks, stalls and missing awards',async()=>{
 const {issue}=await import('./rotation-health.js');
 const t={status:'running',start_at:'2026-12-20T12:00:00Z',lastHand:null};
 const now=Date.parse(t.start_at)+600000;
 assert.match(issue(t,now),/hand/i);
 assert.equal(issue({...t,ruleset:'play_flip_go',lastHand:now-540000,stacks:2,dealFlights:[1],flightIdle:true},now),null);
 const transition={...t,ruleset:'play_flip_go',lastHand:now-540000,stacks:12,dealFlights:[1,2],activeFlight:2};
 assert.equal(issue(transition,now+30000),null);
 assert.match(issue(transition,now+301000),/hand/i);
 assert.match(issue({...transition,activeFlight:1},now+30000),/hand/i);
 assert.match(issue({...t,ruleset:'play_flip_go'},now),/hand/i);
 assert.match(issue({...t,ruleset:'play_flip_go',directGo:true,flightIdle:true,stacks:9,dealFlights:[8],
   lastHand:Date.parse(t.start_at)+55.5*60000},Date.parse(t.start_at)+61*60000),/hand/i);
 assert.equal(issue({...t,ruleset:'play_flip_go',stacks:2,dealFlights:[]},now),null);
 assert.match(issue({...t,ruleset:'play_flip_go',stacks:2,dealFlights:[]},now+56*60000),/hand/i);
 assert.equal(issue({...t,ruleset:'play_flip_go',stacks:2,dealFlights:[2]},now),null);
 assert.match(issue({...t,ruleset:'play_flip_go',stacks:2,dealFlights:[2]},now+301000),/hand/i);
 assert.equal(issue({...t,payout_curve:'gg',lastHand:now+45*60000},now+49*60000),null);
 assert.match(issue({...t,status:'completed',awards:0},now),/award/i);
 assert.match(issue({...t,mode:'SATELLITE'},now),/destination/i);
});

test('health covers every tournament while avoiding cancelled, idle showcase, Club and legacy false positives',async()=>{
 const { DatabaseSync } = await import('node:sqlite');
 const { rotationHealth } = await import('./rotation-health.js');
 const db = new DatabaseSync(':memory:');
 const now = Date.parse('2026-12-20T12:10:00Z');
 try {
  db.exec(`CREATE TABLE tournaments(id, name, mode, ruleset, start_at, enabled, play_money, chip_economy, owner_id, private, target_tournament_id, buyin, fee, entrants, status, bounty_variant);
    CREATE TABLE play_rotation_slots(id,start_at);
    CREATE TABLE hands(id,created_at,tournament_id);
    CREATE TABLE transactions(tournament_id,kind,user_id,reference,currency,amount);
    CREATE TABLE user_tickets(original_target_tournament_id,user_id,source_reference);
    CREATE TABLE tourney_state(tournament_id,state);
    INSERT INTO tournaments VALUES
      ('typed','Typed public','STANDARD','play_holdem_pko','2026-12-20T12:00:00Z',1,1,0,null,0,null,100,0,2,'running',null),
      ('play-rotation-cover-1','Cover Battle','MYSTERY','play_mystery_battle','2026-12-20T12:00:00Z',1,1,0,null,0,null,100,0,2,'running',null),
      ('cancelled','Cancelled','STANDARD','play_holdem_pko','2026-12-20T12:00:00Z',1,1,0,null,0,null,100,0,2,'cancelled',null),
      ('showcase-nlh-1','Showcase','STANDARD','play_holdem_pko','2026-12-20T12:00:00Z',1,1,0,null,0,null,100,0,2,'running',null),
      ('club','Club','STANDARD','play_holdem_pko','2026-12-20T12:00:00Z',1,1,1,7,1,null,100,0,2,'completed',null),
      ('legacy','Legacy','STANDARD',null,'2026-12-20T12:00:00Z',1,1,0,null,0,null,100,0,2,'completed',null),
      ('paid','Paid public','STANDARD',null,'2026-12-20T12:00:00Z',1,0,0,null,0,null,100,0,2,'running',null);
    INSERT INTO play_rotation_slots VALUES ('play-rotation-cover-1','2026-12-20T12:00:00Z');
    INSERT INTO tourney_state VALUES ('play-rotation-cover-1','{"entrants":2,"finished":[],"flights":[{"players":[{"id":1,"stack":100}]}]}');`);
  const health = rotationHealth(db,now);
  assert.equal(health.checked,6);
  assert.deepEqual(health.alerts.map(a=>[a.id,a.reason]),[
    ['play-rotation-cover-1','Incomplete Battle snapshot'],
    ['typed','No first hand'],
    ['paid','No first hand'],
  ]);
 } finally { db.close(); }
});

test('settlement checks ticket references, direct payouts and recovery',async()=>{
 const { DatabaseSync } = await import('node:sqlite');
 const { rotationHealth } = await import('./rotation-health.js');
 const db = new DatabaseSync(':memory:');
 try {
  db.exec(`CREATE TABLE tournaments(id, name, mode, ruleset, start_at, enabled, play_money, chip_economy, owner_id, private, target_tournament_id, buyin, fee, entrants, status, bounty_variant);
    CREATE TABLE play_rotation_slots(id,start_at);
    CREATE TABLE hands(id,created_at,tournament_id);
    CREATE TABLE transactions(tournament_id,kind,user_id,reference,currency,amount);
    CREATE TABLE user_tickets(original_target_tournament_id,user_id,source_reference);
    CREATE TABLE tourney_state(tournament_id,state);
    INSERT INTO tournaments VALUES ('source','Satellite','SATELLITE',null,'2026-12-20T05:00:00Z',1,1,0,null,0,'target',100,0,2,'completed',null),
      ('target','Target','STANDARD',null,'2026-12-20T06:00:00Z',1,1,0,null,0,null,200,0,1,'completed',null);
    INSERT INTO play_rotation_slots SELECT id,start_at FROM tournaments;
    INSERT INTO transactions VALUES ('source','tourney_buyin',1,'a','PLAY',-200),('source','satellite_win',1,'b','TICKET',1),
      ('target','satellite_target_redeem',1,'c','TICKET',-1),('target','tourney_win',1,'d','PLAY',199);
    INSERT INTO user_tickets VALUES ('target',1,'wrong');`);
  const check=()=>rotationHealth(db,Date.parse('2026-12-20T07:00:00Z')).alerts;
  assert.deepEqual(check().map(a=>a.reason),['Check payout total','Ticket without a usable seat record']);
  db.exec("UPDATE user_tickets SET source_reference='b'; UPDATE transactions SET amount=200 WHERE reference='d'");
  assert.deepEqual(check(),[]);
  db.exec(`UPDATE transactions SET kind='ticket_redeem',reference='ticket:redeem:active' WHERE reference='c';
    INSERT INTO transactions VALUES ('target','bubble_protection',2,'promo','PLAY',200),
      ('target','ticket_redeem',3,'ticket:redeem:old','TICKET',-1),
      (null,'ticket_restore',3,'ticket:restore:old','TICKET',1);`);
  assert.deepEqual(check(),[]);
  db.exec("UPDATE tournaments SET ruleset='play_target_satellite' WHERE id='source'; UPDATE transactions SET amount=-300 WHERE reference='a'");
  assert.deepEqual(check(),[]);
  db.exec(`ALTER TABLE tournaments ADD COLUMN gtd;
    CREATE TABLE flip_play_entries(tournament_id,flight,status,user_id);
    INSERT INTO flip_play_entries VALUES ('target',2,'paid',1);
    UPDATE tournaments SET ruleset='play_flip_go',gtd=500 WHERE id='target';
    UPDATE transactions SET amount=500 WHERE reference='d'`);
  assert.deepEqual(check(),[]);
  db.exec(`INSERT INTO flip_play_entries VALUES ('target',2,'paid',1);
    UPDATE tournaments SET fee=10 WHERE id='target';
    UPDATE transactions SET currency='PLAY',amount=-420,kind='tourney_buyin' WHERE reference='ticket:redeem:active'`);
  assert.deepEqual(check(),[]);
  db.exec("UPDATE tournaments SET ruleset='',fee=0,buyin=420 WHERE id='target'");
  assert.deepEqual(check(),[]);
  db.exec("UPDATE transactions SET amount=501 WHERE reference='d'");
  assert.equal(check()[0].reason,'Check payout total');
  db.exec(`UPDATE tournaments SET ruleset='play_mystery_battle',mode='MYSTERY',buyin=92,fee=8,gtd=900,entrants=18 WHERE id='target';
    UPDATE transactions SET amount=-1800 WHERE reference='ticket:redeem:active';
    UPDATE transactions SET amount=900 WHERE reference='d';
    INSERT INTO transactions VALUES ('target','mystery_bounty',1,'battle','PLAY',756)`);
  assert.deepEqual(check(),[]);
  db.exec("UPDATE transactions SET amount=755 WHERE reference='battle'");
  assert.equal(check()[0].reason,'Check payout total');
 } finally {db.close();}
});

test('nine players only in H project direct Go until a booking changes',async()=>{
 const { DatabaseSync } = await import('node:sqlite');
 const { projectedGoStart } = await import('./flip-flight-clock.js');
 const db=new DatabaseSync(':memory:');
 try {
  db.exec(`CREATE TABLE tourney_regs(tournament_id,user_id); CREATE TABLE flip_event_state(event,stage); CREATE TABLE flip_event_tables(event);
   CREATE TABLE flip_event_flights(event); CREATE TABLE flip_play_entries(tournament_id,flight,user_id,status);`);
  const t={id:'flight',start_at:'2026-12-20T12:00:00Z'};
  for(let i=1;i<=9;i++)db.prepare("INSERT INTO flip_play_entries VALUES (?,8,?,'paid')").run(t.id,i);
  assert.equal(projectedGoStart(db,t),Date.parse(t.start_at)+55*60000);
  db.exec("UPDATE flip_play_entries SET flight=7 WHERE user_id=1");
  assert.equal(projectedGoStart(db,t),Date.parse(t.start_at)+60*60000);
  db.exec("INSERT INTO tourney_regs SELECT tournament_id,user_id FROM flip_play_entries; DELETE FROM flip_play_entries");
  assert.equal(projectedGoStart(db,t),Date.parse(t.start_at));
  db.exec("INSERT INTO tourney_regs VALUES ('flight',10)");
  assert.equal(projectedGoStart(db,t),null);
  db.exec("DELETE FROM tourney_regs WHERE user_id=10; INSERT INTO flip_event_state VALUES ('flight','skip')");
  assert.equal(projectedGoStart(db,t),Date.parse(t.start_at));
  db.exec("UPDATE flip_event_state SET stage='go'");
  assert.equal(projectedGoStart(db,t),Date.parse(t.start_at));
  db.exec("INSERT INTO flip_event_flights VALUES ('flight')");
  assert.equal(projectedGoStart(db,t),null);
 } finally {db.close();}
});

test('a daily house satellite feeds the next run of its daily target; only a target that will not run again is reported',async()=>{
 const { DatabaseSync } = await import('node:sqlite');
 const { rotationHealth } = await import('./rotation-health.js');
 const db = new DatabaseSync(':memory:');
 const now = Date.parse('2026-12-29T03:05:00Z');
 try {
  db.exec(`CREATE TABLE tournaments(id, name, mode, ruleset, start_at, enabled, play_money, chip_economy, owner_id, private, target_tournament_id, buyin, fee, entrants, status, bounty_variant);
    CREATE TABLE play_rotation_slots(id,start_at);
    CREATE TABLE hands(id,created_at,tournament_id);
    CREATE TABLE transactions(tournament_id,kind,user_id,reference,currency,amount);
    CREATE TABLE user_tickets(original_target_tournament_id,user_id,source_reference);
    CREATE TABLE tourney_state(tournament_id,state);
    INSERT INTO tournaments VALUES
      ('sat-high','$25 Step','SATELLITE',null,'2026-12-29T23:27:25Z',1,0,0,null,0,'major',25000,2500,6,'registering',null),
      ('major','Sunday Major','STANDARD',null,'2026-12-29T15:27:25Z',1,0,0,null,0,null,22000,2000,120,'registering',null);`);
  const reasons = () => rotationHealth(db,now).alerts.map(a=>[a.id,a.reason]);
  const early = [['sat-high','Satellite target scheduled too early']];
  assert.deepEqual(reasons(),[],'the major runs again the next day, after the satellite');

  db.exec("UPDATE tournaments SET status='cancelled' WHERE id='major'");
  assert.deepEqual(reasons(),early,'a cancelled target does not come back');
  db.exec("UPDATE tournaments SET status='registering', owner_id=7 WHERE id='major'");
  assert.deepEqual(reasons(),early,"an organizer's event runs once");
  db.exec("UPDATE tournaments SET owner_id=null, ruleset='play_deepstack' WHERE id='major'");
  assert.deepEqual(reasons(),early,'a scheduled one-off runs once');
  db.exec("UPDATE tournaments SET ruleset=null, enabled=0 WHERE id='major'");
  assert.deepEqual(reasons(),[['sat-high','Missing satellite destination']]);
  db.exec("UPDATE tournaments SET enabled=1 WHERE id='major'; UPDATE tournaments SET ruleset='play_satellite' WHERE id='sat-high'");
  assert.deepEqual(reasons(),early,'a one-off satellite needs a target that starts later');

  db.exec("UPDATE tournaments SET ruleset=null, status='running', start_at='2026-12-29T02:55:00Z' WHERE id='sat-high'; UPDATE tournaments SET start_at='2026-12-28T15:27:25Z', status='completed' WHERE id='major'");
  assert.deepEqual(reasons(),[['sat-high','No first hand']],'a running satellite is still checked for stalls');
 } finally { db.close(); }
});
