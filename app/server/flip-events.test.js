import {flipPosting} from './flip-posts.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {flipFlights} from './flip-play-money.js';
import { DatabaseSync } from 'node:sqlite';
import { createFlipEvents } from './flip-events.js';

test('multi-entry flight allocates three balanced tables at seventeen entrants and one Go qualifier per table', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE tournaments(id TEXT PRIMARY KEY,name TEXT,start_at TEXT,starting_stack INTEGER,ruleset TEXT,chip_economy INTEGER, status TEXT);
    CREATE TABLE users(id INTEGER PRIMARY KEY,nick TEXT);
    CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER);
    CREATE TABLE flip_play_entries(id TEXT PRIMARY KEY,tournament_id TEXT,user_id INTEGER,flight INTEGER,stack_no INTEGER,amount INTEGER,status TEXT);
    CREATE TABLE hands(hand_id TEXT PRIMARY KEY,tournament_id TEXT,hand_no INTEGER,table_id TEXT,table_name TEXT,game TEXT,players TEXT,board TEXT,pot INTEGER,result TEXT,actions TEXT,meta TEXT);`);
  const start = Date.UTC(2026, 10, 30, 0, 0);
  db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?)').run('flip-multi', 'Multi', new Date(start).toISOString(), 1000, 'play_flip_go', 0, 'registering');
  for (let user = 1; user <= 17; user++) {
    db.prepare('INSERT INTO users VALUES(?,?)').run(user,`Flip player ${user}`);
    db.prepare('INSERT INTO tourney_regs VALUES(?,?)').run('flip-multi', user);
    db.prepare('INSERT INTO flip_play_entries VALUES(?,?,?,?,?,?,?)').run(`e${user}`, 'flip-multi', user, 1, 1, 100, 'paid');
  }
  let now = start + 66 * 60_000;
  const go = [];
  const events = createFlipEvents(db, { clock: () => now, discardMs: 1, showdownMs:0 });
  const tournament = db.prepare('SELECT * FROM tournaments WHERE id=?').get('flip-multi');
  assert.equal(events.start(tournament), true);
  db.exec("CREATE TRIGGER fail_second BEFORE INSERT ON flip_event_tables WHEN NEW.table_no=2 BEGIN SELECT RAISE(ABORT,'second table unavailable'); END");
  assert.throws(()=>events.tick(tournament,()=>{}),/second table unavailable/);
  for(const name of ['flip_event_tables','flip_sessions','flip_players'])assert.equal(db.prepare('SELECT COUNT(*) n FROM '+name).get().n,0);
  db.exec('DROP TRIGGER fail_second');
  events.tick(tournament, (_t, field) => go.push(field));
  const tables = db.prepare('SELECT flight,table_no,session FROM flip_event_tables WHERE event=? ORDER BY table_no').all('flip-multi');
  assert.deepEqual(tables.map((row) => row.table_no), [1, 2, 3]);
  assert.deepEqual(tables.map((row) => db.prepare('SELECT count(*) n FROM flip_players WHERE session_id=?').get(row.session).n), [5, 6, 6]);
  const firstTable = db.prepare('SELECT user_id,seat FROM flip_players WHERE session_id=? ORDER BY seat').all(tables[0].session);
  for (const player of firstTable) {
    const view = events.view(tournament.id, player.user_id);
    assert.equal(view.seat, player.seat, 'participant table uses the persisted seat, including nonzero seats');
    assert.equal(view.nick, `Flip player ${player.user_id}`);
    assert.deepEqual(view.opponents.map(p => p.seat), firstTable.filter(p => p.user_id !== player.user_id).map(p => p.seat));
    assert.deepEqual(view.opponents.map(p => p.nick), firstTable.filter(p => p.user_id !== player.user_id).map(p => `Flip player ${p.user_id}`));
  }
  for (let i = 0; i < 30 && !go.length; i++) {
    now += 1000;
    events.tick(tournament, (_t, field) => go.push(field));
  }
  assert.equal(go.length, 1);
  assert.equal(go[0].length, 3);
  assert.equal(new Set(go[0].map((p) => p.userId)).size, 3);
  assert.equal(db.prepare("SELECT count(*) n FROM flip_players WHERE state='qualified'").get().n, 3);
  db.close();
});

test('nine unique paid players in the last flight proceed directly to regular play with all purchased chips',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE tournaments(id,status,start_at,max_players); CREATE TABLE tourney_regs(tournament_id,user_id); CREATE TABLE flip_play_entries(tournament_id,user_id,flight,status); CREATE TABLE hands(hand_id,tournament_id); CREATE TABLE users(id,nick,country)");
  const t={id:'nine',start_at:new Date(0).toISOString(),starting_stack:1000};
  db.prepare("INSERT INTO tournaments VALUES('nine','registering',?,9)").run(t.start_at);
  for(let id=1;id<=9;id++){
    db.prepare('INSERT INTO users VALUES(?,?,?)').run(id,'Player '+id,'RO');
    db.prepare('INSERT INTO tourney_regs VALUES(?,?)').run(t.id,id);
    for(let n=0;n<(id===1?5:1);n++)db.prepare("INSERT INTO flip_play_entries VALUES(?,?,8,'paid')").run(t.id,id);
  }
  let now=0;const events=createFlipEvents(db,{clock:()=>now});events.start(t);
  const seats=[];const play=(_t,field,info)=>seats.push({field,info});
  events.tick(t,play);assert.equal(seats.length,0);
  now=55*60000;events.tick(t,play);events.tick(t,play);
  assert.equal(seats.length,1);assert.equal(seats[0].info.skippedFlip,true);
  assert.deepEqual(seats[0].field.map(p=>p.stack),[5000,1000,1000,1000,1000,1000,1000,1000,1000]);
  assert.equal(events.view(t.id,1).stage,'go');assert.equal(events.view(t.id,10).stage,'waiting');
  assert.equal(db.prepare('SELECT count(*) n FROM flip_event_tables').get().n,0);
  const flight=flipFlights(db,t.id,1)[7];
  assert.equal(flight.phase,'completed','Direct Go advancement completes flight H without a Flip session');
  assert.deepEqual(flight.summary,{players:9,stackPurchases:13,playersLeft:9,qualifiers:9,qualifyingChips:13000,stacks:{largest:5000,smallest:1000,average:1444,total:13000}});
  assert.deepEqual(flight.qualifiedPlayers,Array.from({length:9},(_,i)=>({rank:i+1,id:i+1,nick:'Player '+(i+1),country:'RO',chips:i===0?5000:1000})), 'Direct Go qualifiers preserve every paid identity and carried stack');
  assert.ok(flipFlights(db,t.id,1).slice(0,7).every(f=>f.summary.qualifiers===0),'Direct advancement belongs only to flight H');
  db.close();
});

test('native final Flip hand persists contested pot, separate return, and unchanged qualifier once',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE tournaments(id PRIMARY KEY,name,start_at,starting_stack,ruleset,chip_economy,status);
 CREATE TABLE users(id PRIMARY KEY,nick); CREATE TABLE tourney_regs(tournament_id,user_id);
 CREATE TABLE flip_play_entries(id PRIMARY KEY,tournament_id,user_id,flight,stack_no,amount,status);
 CREATE TABLE hands(hand_id PRIMARY KEY,tournament_id,hand_no,table_id,table_name,game,players,board,pot,result,actions,meta);`);
 const t={id:'native',name:'Native replay',start_at:new Date(0).toISOString(),starting_stack:1000};
 db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?)').run(t.id,t.name,t.start_at,1000,'play_flip_go',0,'registering');
 for(const id of [1,2]){
  db.prepare('INSERT INTO users VALUES(?,?)').run(id,'Bot '+id);
  db.prepare('INSERT INTO tourney_regs VALUES(?,?)').run(t.id,id);
  db.prepare("INSERT INTO flip_play_entries VALUES(?,?,?,1,1,100,'paid')").run('entry'+id,t.id,id);
 }
 let now=0;const events=createFlipEvents(db,{clock:()=>now,discardMs:1000,showdownMs:0});events.start(t);events.tick(t,()=>assert.fail('Go started early'));
 const session=db.prepare('SELECT session FROM flip_event_tables').get().session;
 const cards=s=>s.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
 db.prepare('UPDATE flip_sessions SET boards=? WHERE id=?').run(JSON.stringify([cards('5c Th 8h 4c 2c')]),session);
 for(const [id,stack,hand] of [[1,7000,'Ah 6h 7s'],[2,19000,'Kc 8d 2d']])
  db.prepare('UPDATE flip_players SET stack=?,hand=?,discarded=2 WHERE session_id=? AND user_id=?').run(stack,JSON.stringify(cards(hand)),session,id);
 db.prepare('UPDATE flip_sessions SET hand_metadata=? WHERE id=?').run(JSON.stringify(flipPosting([{userId:1,seat:0,stack:7000},{userId:2,seat:1,stack:19000}],{button:0,level:1})),session);
 events.tick(t,()=>assert.fail('Go started early'));
 const hand=db.prepare('SELECT * FROM hands').get(),result=JSON.parse(hand.result);
 assert.equal(hand.pot,14000);assert.equal(result.totalCommitted,26000);
 assert.deepEqual(result.returns,[{key:2,amount:12000}]);
 assert.deepEqual(result.winners,[{id:2,board:0,amount:14000}]);
 assert.equal(JSON.parse(hand.meta).potSemantics,'contested-v1');
 assert.equal(JSON.parse(hand.meta).posting.postedPot,350);
 assert.deepEqual(JSON.parse(hand.meta).posting.players.map(p=>p.behind),[6875,18775]);
 const view=events.view(t.id,2);assert.equal(view.showdown.pot,14000);assert.equal(view.showdown.totalCommitted,26000);
 assert.deepEqual(view.showdown.returns,[{seat:2,amount:12000}]);
 db.prepare('UPDATE flip_sessions SET discard_opens_at=? WHERE id=?').run(new Date(now+18000).toISOString(),session);
 db.prepare('UPDATE flip_sessions SET hand_metadata=? WHERE id=?').run(JSON.stringify({button:1}),session);
 const held=events.view(t.id,2);assert.equal(held.stage,'showdown');
 assert.deepEqual(held.scene.showdown.posting,{button:0});
 assert.deepEqual(held.scene.showdown.returns,[{id:2,amount:12000}]);
 assert.equal(held.scene.showdown.pot,14000);
 assert.deepEqual(held.scene.showdown.hands.map(p=>p.cards),[['Ah','6h'],['Kc','8d']]);
 assert.ok(held.scene.players.every(p=>p.cards.length===0));
 assert.equal(held.hand,undefined);assert.equal(held.posting,undefined);
 assert.equal(held.scene.showdown.endsAt,new Date(now+18000).toISOString());
 const go=[];now=3600000;events.tick(t,(_t,field)=>go.push(field));events.tick(t,(_t,field)=>go.push(field));
 assert.deepEqual(go,[[{userId:2,stack:26000}]]);assert.equal(db.prepare('SELECT count(*) n FROM hands').get().n,1);
 db.close();
});

test('multi-flight qualified stacks wait for the Go clock and seat exactly once after reload',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE tournaments(id TEXT PRIMARY KEY,name TEXT,start_at TEXT,starting_stack INTEGER,ruleset TEXT,chip_economy INTEGER,status TEXT);
 CREATE TABLE users(id INTEGER PRIMARY KEY,nick TEXT); CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER);
 CREATE TABLE flip_play_entries(id TEXT PRIMARY KEY,tournament_id TEXT,user_id INTEGER,flight INTEGER,stack_no INTEGER,amount INTEGER,status TEXT);
 CREATE TABLE hands(hand_id TEXT PRIMARY KEY,tournament_id TEXT,hand_no INTEGER,table_id TEXT,table_name TEXT,game TEXT,players TEXT,board TEXT,pot INTEGER,result TEXT,actions TEXT,meta TEXT);`);
 const start=Date.UTC(2026,10,30,0,0), t={id:'clock-boundary',name:'Clock boundary',start_at:new Date(start).toISOString(),starting_stack:1000};
 db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?)').run(t.id,t.name,t.start_at,1000,'play_flip_go',0,'registering');
 for(const [flight,ids] of [[1,[1,2]],[2,[3,4]]]) for(const id of ids){
   db.prepare('INSERT INTO users VALUES(?,?)').run(id,'Clock '+id);
   db.prepare('INSERT INTO tourney_regs VALUES(?,?)').run(t.id,id);
   db.prepare('INSERT INTO flip_play_entries VALUES(?,?,?,?,?,?,?)').run(`entry-${id}`,t.id,id,flight,1,100,'paid');
 }
 // Archived marker, deliberately not a played fixture hand.
 db.prepare('INSERT INTO hands VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(
   'archived:clock-boundary',t.id,0,'archived-clock','Clock boundary · archived',
   'holdem','[]','',0,'{}','[]',JSON.stringify({archived:true}));
 const beforeHands=db.prepare('SELECT * FROM hands ORDER BY hand_id').all().map(row=>({...row}));
 const beforeEntries=db.prepare('SELECT * FROM flip_play_entries WHERE tournament_id=? ORDER BY id').all(t.id).map(row=>({...row}));
 let now=start+59*60_000+59_999;
 let events=createFlipEvents(db,{clock:()=>now,discardMs:1,showdownMs:0,initialButton:0});
 assert.equal(events.start(t),true);
 // Let the actual controller create both flight sessions, then seed only the
 // already-finalized qualified outcomes; this test does not claim to replay
 // the seeded finalists' hands.
 events.tick(t,()=>assert.fail('Go must not start before the one-hour boundary'));
 const refs=db.prepare('SELECT flight,session FROM flip_event_tables WHERE event=? ORDER BY flight').all(t.id);
 assert.deepEqual(refs.map(r=>r.flight),[1,2]);
 for(const [flight,ref] of refs.entries()){
   const players=db.prepare('SELECT user_id FROM flip_players WHERE session_id=? ORDER BY seat').all(ref.session);
   db.prepare("UPDATE flip_players SET state='eliminated',stack=0 WHERE session_id=?").run(ref.session);
   db.prepare("UPDATE flip_players SET state='qualified',stack=? WHERE session_id=? AND user_id=?").run(flight===0?6000:8000,ref.session,players[0].user_id);
   db.prepare("UPDATE flip_sessions SET state='finalized',discard_opens_at=NULL WHERE id=?").run(ref.session);
 }
 const handCount=()=>db.prepare('SELECT count(*) n FROM hands').get().n;
 const beforeRegs=db.prepare('SELECT user_id FROM tourney_regs WHERE tournament_id=? ORDER BY user_id').all(t.id).map(row=>({...row}));
 assert.equal(handCount(),1);
 // Controller reload before the deadline must preserve the waiting state.
 events=createFlipEvents(db,{clock:()=>now,discardMs:1,showdownMs:0,initialButton:0});
 events.tick(t,()=>assert.fail('Reloaded controller must still wait before Go'));
 assert.equal(db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(t.id).stage,'multi');
 assert.deepEqual(db.prepare('SELECT * FROM hands ORDER BY hand_id').all().map(row=>({...row})),beforeHands);
 now=start+60*60_000-1;
 events.tick(t,()=>assert.fail('59:59.999 must still wait'));
 assert.equal(db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(t.id).stage,'multi');
 const go=[]; now=start+60*60_000;
 events.tick(t,(_event,field)=>go.push(field));
 assert.deepEqual(go.map(field=>field.toSorted((a,b)=>a.userId-b.userId)),[[{userId:1,stack:6000},{userId:3,stack:8000}]]);
 assert.equal(db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(t.id).stage,'go');
 assert.deepEqual(db.prepare('SELECT * FROM hands ORDER BY hand_id').all().map(row=>({...row})),beforeHands);
 const entries=db.prepare('SELECT * FROM flip_play_entries WHERE tournament_id=? ORDER BY id').all(t.id).map(row=>({...row}));
 assert.deepEqual(entries,beforeEntries);
 // Repeated ticks and a second controller reload cannot seat a duplicate Go.
 events.tick(t,(_event,field)=>go.push(field));
 events=createFlipEvents(db,{clock:()=>now,discardMs:1,showdownMs:0,initialButton:0});
 events.tick(t,(_event,field)=>go.push(field));
 assert.equal(go.length,1);
 assert.deepEqual(db.prepare('SELECT * FROM hands ORDER BY hand_id').all().map(row=>({...row})),beforeHands);
 assert.deepEqual(db.prepare('SELECT * FROM flip_play_entries WHERE tournament_id=? ORDER BY id').all(t.id).map(row=>({...row})),beforeEntries);
 assert.deepEqual(db.prepare('SELECT user_id FROM tourney_regs WHERE tournament_id=? ORDER BY user_id').all(t.id).map(row=>({...row})),beforeRegs);
 db.close();
});

test('short Flip tables get the first numbers without changing opponent groups or purchased stacks', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE tournaments(id,status,start_at,max_players);
    CREATE TABLE tourney_regs(tournament_id,user_id);
    CREATE TABLE flip_play_entries(tournament_id,user_id,flight,status);
    CREATE TABLE hands(hand_id,tournament_id);
    CREATE TABLE users(id,nick,country);`);
  const t = { id: 'sizes', start_at: new Date(0).toISOString(), starting_stack: 1000 };
  db.prepare("INSERT INTO tournaments VALUES('sizes','registering',?,100)").run(t.start_at);
  const enter = db.prepare("INSERT INTO flip_play_entries VALUES('sizes',?,?,'paid')");
  // Two observed fields and an evenly divisible control. Purchases are synthetic.
  const fields = [[1, 16, 16, [8, 8]], [2, 87, 316, [7, ...Array(10).fill(8)]],
    [3, 94, 343, [7, 7, ...Array(10).fill(8)]]];
  for (let id = 1; id <= 94; id++) {
    db.prepare("INSERT INTO users VALUES(?,?,'RO')").run(id, 'Player '+id);
    db.prepare("INSERT INTO tourney_regs VALUES('sizes',?)").run(id);
  }
  for (const [flight, players, units] of fields) {
    for (let i = 0; i < units; i++) enter.run(i % players + 1, flight);
  }
  const opts = { clock: () => 20 * 60_000 };
  const events = createFlipEvents(db, opts);
  events.start(t);
  events.tick(t, () => assert.fail('Go started early'));
  const read = () => db.prepare(`SELECT f.flight,f.table_no,f.session,p.user_id,p.purchased_stack
    FROM flip_event_tables f JOIN flip_players p ON p.session_id=f.session
    WHERE f.event='sizes' ORDER BY f.flight,f.table_no,p.user_id`).all();
  const seats = read();
  for (const [flight, players, units, sizes] of fields) {
    const rows = seats.filter(r => r.flight === flight);
    assert.equal(rows.length, players);
    assert.equal(new Set(rows.map(r => r.user_id)).size, players);
    assert.equal(rows.reduce((n,r) => n+r.purchased_stack, 0), units*1000);
    assert.deepEqual(sizes.map((_,i) => rows.filter(r => r.table_no === i+1).length), sizes);
    for (let n = 1; n <= sizes.length; n++) {
      const group = rows.filter(r => r.table_no === n);
      assert.equal(new Set(group.map(r => r.user_id % sizes.length)).size, 1);
    }
  }
  createFlipEvents(db, opts).tick(t, () => assert.fail('Go started early'));
  assert.deepEqual(read(), seats);
  db.close();
});
