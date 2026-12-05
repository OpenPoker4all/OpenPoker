import test from 'node:test';
import assert from 'node:assert/strict';
import reference from './fixtures/native-flip-stage-c-20261202.json' with { type: 'json' };
import { flipBonus } from './flip-bonus.js';
import { resolveFlipBoards, flipPotSummary } from './flip.js';
import { flipPosting, nextFlipButton } from './flip-posts.js';

const cards = values => values.map(([r,s]) => ({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
const object = map => Object.fromEntries([...map].filter(([,n])=>n).sort(([a],[b])=>a-b));
function replay(data) {
  let stacks = new Map(Object.entries(data.purchases).map(([id,n])=>[Number(id),n]));
  let bonuses = 0, priorButton;
  assert.equal([...stacks.values()].reduce((a,b)=>a+b,0), data.purchasedChips);
  for (const hand of data.hands) {
    assert.match(hand.sourceSHA256, /^[a-f0-9]{64}$/);
    assert.deepEqual(hand.players.map(p=>p.id), [...stacks.keys()].sort((a,b)=>a-b));
    const deck = [...hand.players.flatMap(p=>[...p.hole,p.discard]), ...hand.boards.flat()];
    assert.equal(new Set(deck).size, deck.length, 'Native deal uses unique cards');
    const seats = hand.players.map(p=>{
      const bonus = flipBonus(cards([...p.hole,p.discard]),data.purchases[p.id]);
      assert.equal(bonus,p.bonus,hand.handId+' bonus recipient and purchase base');
      bonuses += bonus;
      return {id:p.id,userId:p.id,seat:p.id-1,stack:stacks.get(p.id)+bonus,hole:cards(p.hole)};
    });
    if (priorButton !== undefined) assert.equal(nextFlipButton(seats.map(p=>p.seat),priorButton),hand.button);
    priorButton = hand.button;
    const posting = flipPosting(seats,hand);
    assert.equal(posting.postedPot,hand.postedPot,hand.handId+' forced pot');
    assert.equal(posting.players.reduce((sum,p)=>sum+p.behind+p.posted,0),seats.reduce((sum,p)=>sum+p.stack,0));
    const result = resolveFlipBoards(seats,hand.boards.map(cards),[]);
    const awards = new Map();
    for (const gain of result.gains) awards.set(gain.id,(awards.get(gain.id)||0)+gain.amount);
    assert.deepEqual(object(awards),hand.awards,hand.handId+' every contested award');
    assert.deepEqual(object(new Map(result.returns.map(r=>[r.key,r.amount]))),hand.returns,hand.handId+' uncalled returns');
    assert.equal(flipPotSummary(result).pot,Object.values(hand.awards).reduce((a,b)=>a+b,0));
    stacks = new Map(result.winners.map(p=>[p.id,p.stack]));
    assert.equal([...stacks.values()].reduce((a,b)=>a+b,0),data.purchasedChips+bonuses);
  }
  assert.equal(bonuses,data.bonusChips);
  assert.deepEqual(object(stacks),data.qualifiers);
}
test('native seven-player Flip table replays all five hands, later bonus and 48,000-chip qualifier',()=>replay(reference));
test('native replay detects redirected awards, returns and later bonus credits',()=>{
  for (const field of ['award','return','bonus']) {
    const bad=structuredClone(reference);
    if(field==='award') {bad.hands[1].awards['3']--;bad.hands[1].awards['7']++;}
    if(field==='return') {delete bad.hands[1].returns['5'];bad.hands[1].returns['7']=26500;}
    if(field==='bonus') {bad.hands[1].players[0].bonus--;bad.hands[1].players[1].bonus++;}
    assert.throws(()=>replay(bad),{code:'ERR_ASSERTION'});
  }
});

import { DatabaseSync } from 'node:sqlite';
import { createFlipSessionStore } from './flip-session.js';
test('native flight survives a reload after each hand and persists the sole 48,000-chip qualifier once',()=>{
  const db=new DatabaseSync(':memory:');
  let now=0;
  const open=()=>createFlipSessionStore(db,{clock:()=>now,discardMs:1000,showdownMs:0,initialButton:0});
  const id=open().create(Object.entries(reference.purchases).map(([userId,stack])=>({userId:Number(userId),stack})));
  try {
    for (const [index,hand] of reference.hands.entries()) {
      const players=db.prepare("SELECT user_id,seat,stack FROM flip_players WHERE session_id=? AND state='active' ORDER BY seat").all(id);
      assert.deepEqual(players.map(p=>p.user_id),hand.players.map(p=>p.id));
      const metadata=JSON.parse(db.prepare('SELECT hand_metadata FROM flip_sessions WHERE id=?').get(id).hand_metadata);
      assert.equal(metadata.button,hand.button,'Persisted survivor button matches native next hand');
      for(const player of hand.players) db.prepare('UPDATE flip_players SET hand=? WHERE session_id=? AND user_id=?')
        .run(JSON.stringify(cards([...player.hole,player.discard])),id,player.id);
      const posting=flipPosting(players.map(p=>({userId:p.user_id,seat:p.seat,
        stack:p.stack+hand.players.find(h=>h.id===p.user_id).bonus})),hand);
      // Supply the recorded deal to the disposable store, including its frozen posts.
      // Do not replace the carried stacks or original purchase bases.
      db.prepare('UPDATE flip_sessions SET boards=?,hand_metadata=? WHERE id=?')
        .run(JSON.stringify(hand.boards.map(cards)),JSON.stringify(posting),id);
      const store=open();
      for(const player of hand.players) store.discard(id,player.id,2);
      store.advance(id);
      const persisted=db.prepare('SELECT results FROM flip_rounds WHERE session_id=? AND round_no=?').get(id,index+1);
      const result=JSON.parse(persisted.results);
      const expected=new Map(Object.entries(hand.awards).map(([key,n])=>[Number(key),n]));
      for(const [key,n] of Object.entries(hand.returns))expected.set(Number(key),(expected.get(Number(key))||0)+n);
      assert.deepEqual(object(new Map(result.winners.map(p=>[p.id,p.stack]))),object(expected));
      assert.deepEqual(result.seats.map(p=>[p.id,p.bonus,p.purchasedStack]),
        hand.players.map(p=>[p.id,p.bonus,reference.purchases[p.id]]));
      assert.equal(result.posting.postedPot,hand.postedPot);
      now++;
    }
    assert.deepEqual(open().finalize(id),[{userId:5,stack:48000}]);
    open().advance(id);
    assert.deepEqual(open().finalize(id),[{userId:5,stack:48000}]);
    assert.equal(db.prepare('SELECT count(*) n FROM flip_rounds WHERE session_id=?').get(id).n,5);
    assert.equal(db.prepare("SELECT count(*) n FROM flip_players WHERE session_id=? AND state='qualified'").get(id).n,1);
  } finally {db.close();}
});
