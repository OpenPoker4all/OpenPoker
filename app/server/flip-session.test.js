import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createFlipSessionStore } from './flip-session.js';
import {flipBonus} from './flip-bonus.js';

test('native two-board settlement keeps the next deal hidden for the observed 38-second interval',()=>{
 const db=new DatabaseSync(':memory:');let now=0;
 const open=()=>createFlipSessionStore(db,{clock:()=>now,discardMs:1,initialButton:0});
 const store=open(),id=store.create([1,2,3],1000);
 const cards=s=>s.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
 db.prepare('UPDATE flip_sessions SET boards=? WHERE id=?').run(JSON.stringify([cards('2h 4s 7d 8c Th'),cards('2c 4d 7s 8h Tc')]),id);
 ['As Ac 3d','Ks Kd 5h','Qs Qd 6h'].forEach((h,i)=>db.prepare('UPDATE flip_players SET hand=?,discarded=2 WHERE session_id=? AND user_id=?').run(JSON.stringify(cards(h)),id,i+1));
 now=1;store.advance(id);
 assert.equal(Date.parse(db.prepare('SELECT discard_opens_at FROM flip_sessions WHERE id=?').get(id).discard_opens_at),38001);
 now=38000;assert.equal(open().view(id,1).state,'showdown');
 assert.throws(()=>open().finalize(id),/qualifier/i);
 now=38001;assert.equal(open().finalize(id)[0].stack,3000);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_rounds WHERE session_id=?').get(id).n,1);
 db.close();
});

test('Flip session shows the Flip deal to tablemates, enforces discard ownership/deadline, reloads, and finalizes Go stacks', () => {
  const db = new DatabaseSync(':memory:'); let now = 1_700_000_000_000; const store = createFlipSessionStore(db, { clock: () => now, discardMs: 1000, showdownMs:0 });
  const id = store.create([11, 22], 3000); const a = store.view(id, 11); const b = store.view(id, 22);
  assert.equal(a.players.find((p) => p.userId === 11).hand.length, 3); assert.deepEqual(b.players.find((p) => p.userId === 11).hand, a.players.find((p) => p.userId === 11).hand);
  assert.ok(store.view(id, 33).players.every(p => p.hand === undefined));
  store.discard(id, 22, 0); store.discard(id, 11, 1); assert.throws(() => store.discard(id, 11, 0), /already/i);
  now += 1001; const result = store.advance(id); assert.equal(['discard', 'finalized'].includes(result.state), true);
  const reloaded = createFlipSessionStore(db, { clock: () => now, showdownMs:0 });
  const hist=JSON.parse(db.prepare('SELECT discards FROM flip_rounds WHERE session_id=? AND round_no=1').get(id).discards);
  assert.deepEqual(hist.find(p=>p.id===11).card,a.players.find(p=>p.userId===11).hand[1]);
  for(let i=0;i<100 && reloaded.view(id,22).state==='discard';i++){now+=31000;reloaded.advance(id);}
  assert.equal(reloaded.view(id, 22).state, 'finalized');
  const stacks = reloaded.finalize(id); assert.equal(stacks.length, 1);
  assert.equal(reloaded.view(id, 11).state, 'finalized'); db.close();
});

test('a later Flip Bonus credits its recipient from their purchased stack and replays once after reload', () => {
  const db = new DatabaseSync(':memory:');
  let now = 0;
  const open = () => createFlipSessionStore(db, {clock: () => now, discardMs: 1, showdownMs:0});
  const cards = s => s.split(' ').map(([r,s]) => ({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
  const store = open(), id = store.create([{userId:1,stack:1000},{userId:2,stack:2000}]);
  function deal(board, a, b) {
    db.prepare('UPDATE flip_sessions SET boards=? WHERE id=?').run(JSON.stringify([cards(board)]),id);
    [a,b].forEach((h,i)=>db.prepare('UPDATE flip_players SET hand=? WHERE session_id=? AND user_id=?').run(JSON.stringify(cards(h)),id,i+1));
  }
  // Player 1 wins the main pot; player 2 retains 1,000 uncalled.
  deal('2h 4s 7d 8c Th','As Ac 3d','Ks Kd 5h');
  now++; store.advance(id);
  assert.deepEqual(store.view(id,1).players.map(p=>p.stack),[2000,1000]);
  deal('3c 4d 8s 9h Js','Ah Kh 6h','Qd Qs 2h');
  now++; const resumed = open(); resumed.advance(id);
  const rows = () => db.prepare('SELECT results FROM flip_rounds WHERE session_id=? ORDER BY round_no').all(id).map(r=>JSON.parse(r.results));
  const r = rows()[1];
  assert.deepEqual(r.seats.map(s=>[s.id,s.stackBeforeBonus,s.bonus,s.stack]),[[1,2000,2000,4000],[2,1000,0,1000]]);
  assert.equal(r.winners.reduce((n,s)=>n+s.stack,0),5000);
  open().advance(id); assert.equal(rows().length,2);
  db.close();
});

test('posting metadata survives reload, freezes per hand, advances its button and preserves gross chips', () => {
  const db = new DatabaseSync(':memory:'); let now=0;
  const open=()=>createFlipSessionStore(db,{clock:()=>now,discardMs:1,showdownMs:0,initialButton:6});
  const store=open(), id=store.create(Array.from({length:8},(_,seat)=>({userId:seat+1,stack:1000})));
  const noBonus=[{r:'2',s:'c',v:2},{r:'5',s:'d',v:5},{r:'9',s:'h',v:9}];
  db.prepare('UPDATE flip_players SET hand=? WHERE session_id=?').run(JSON.stringify(noBonus),id);
  const first=store.view(id,1).posting;
  assert.deepEqual([first.button,first.smallBlindSeat,first.bigBlindSeat,first.level,first.postedPot],[6,7,0,1,500]);
  now=300_000;
  assert.deepEqual(open().view(id,1).posting,first);
  now++;
  store.advance(id);
  const history=JSON.parse(db.prepare('SELECT results FROM flip_rounds WHERE session_id=? AND round_no=1').get(id).results);
  assert.deepEqual(history.posting,first);
  assert.equal(history.winners.reduce((sum,p)=>sum+p.stack,0),8000);
  const next=store.view(id,1).posting;
  assert.equal(next.level,2);
  assert.notEqual(next.button,first.button);
  const persisted=db.prepare('SELECT user_id,stack,purchased_stack,hand FROM flip_players WHERE session_id=? AND state=?').all(id,'active');
  assert.equal(next.players.reduce((sum,p)=>sum+p.behind+p.posted,0),persisted.reduce((sum,p)=>sum+p.stack+flipBonus(JSON.parse(p.hand),p.purchased_stack),0));
  db.close();
});

test('legacy sessions with null posting metadata keep the old result and restart behavior', () => {
  const db = new DatabaseSync(':memory:'); let now=0;
  const store=createFlipSessionStore(db,{clock:()=>now,discardMs:1,showdownMs:0,initialButton:0});
  const id=store.create([1,2],1000);
  db.prepare('UPDATE flip_sessions SET hand_metadata=NULL WHERE id=?').run(id);
  assert.equal(store.view(id,1).posting,undefined);
  now++;
  createFlipSessionStore(db,{clock:()=>now,discardMs:1,showdownMs:0}).advance(id);
  const result=JSON.parse(db.prepare('SELECT results FROM flip_rounds WHERE session_id=?').get(id).results);
  assert.equal(result.posting,undefined);
  assert.equal(db.prepare('SELECT hand_metadata FROM flip_sessions WHERE id=?').get(id).hand_metadata,null);
  db.close();
});

test('a persisted showdown hold hides the prepared next hand and opens discard at its frozen level', () => {
  const db=new DatabaseSync(':memory:'); let now=299_990;
  const options={clock:()=>now,discardMs:1000,showdownMs:20,initialButton:0};
  const store=createFlipSessionStore(db,options),id=store.create([{userId:1,stack:1000},{userId:2,stack:2000}]);
  const cards=s=>s.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
  db.prepare('UPDATE flip_sessions SET created_at=?,boards=? WHERE id=?').run(new Date(0).toISOString(),JSON.stringify([cards('2h 4s 7d 8c Th')]),id);
  db.prepare('UPDATE flip_players SET hand=? WHERE session_id=? AND user_id=1').run(JSON.stringify(cards('As Ac 3d')),id);
  db.prepare('UPDATE flip_players SET hand=? WHERE session_id=? AND user_id=2').run(JSON.stringify(cards('Ks Kd 5h')),id);
  db.prepare('UPDATE flip_players SET discarded=0 WHERE session_id=?').run(id);
  now=299_991;store.advance(id);
  const row=db.prepare('SELECT discard_opens_at,deadline FROM flip_sessions WHERE id=?').get(id);
  assert.equal(Date.parse(row.discard_opens_at),300_011);
  assert.equal(Date.parse(row.deadline),301_011);
  const held=createFlipSessionStore(db,options).view(id,1);
  assert.equal(held.state,'showdown');
  assert.equal(held.posting,undefined);
  assert.ok(held.players.every(p=>p.hand===undefined));
  assert.throws(()=>store.discard(id,1,0),/closed/i);
  assert.throws(()=>store.finalize(id),/qualifier/i);
  store.advance(id);
  assert.equal(db.prepare('SELECT count(*) n FROM flip_rounds WHERE session_id=?').get(id).n,1);
  now=300_011;
  const opened=createFlipSessionStore(db,options).view(id,1);
  assert.equal(opened.state,'discard');
  assert.equal(opened.posting.level,2);
  assert.equal(opened.players.find(p=>p.userId===1).hand.length,3);
  db.close();
});

test('a final settlement remains showdown through reload before Go can finalize',()=>{
  const db=new DatabaseSync(':memory:');let now=0;
  const options={clock:()=>now,discardMs:1,showdownMs:20,initialButton:0};
  const store=createFlipSessionStore(db,options),id=store.create([1,2],1000);
  const cards=s=>s.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
  db.prepare('UPDATE flip_sessions SET boards=? WHERE id=?').run(JSON.stringify([cards('2h 4s 7d 8c Th')]),id);
  db.prepare('UPDATE flip_players SET hand=?,discarded=2 WHERE session_id=? AND user_id=1').run(JSON.stringify(cards('As Ac 3d')),id);
  db.prepare('UPDATE flip_players SET hand=?,discarded=2 WHERE session_id=? AND user_id=2').run(JSON.stringify(cards('Ks Kd 5h')),id);
  now=1;store.advance(id);
  assert.equal(db.prepare('SELECT state FROM flip_sessions WHERE id=?').get(id).state,'finalized');
  assert.equal(createFlipSessionStore(db,options).view(id,1).state,'showdown');
  assert.throws(()=>store.finalize(id),/qualifier/i);
  now=21;
  assert.equal(store.view(id,1).state,'finalized');
  assert.equal(store.finalize(id).length,1);
  db.close();
});
