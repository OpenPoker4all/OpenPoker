import test from 'node:test';
import assert from 'node:assert/strict';
import { combineGoStacks, discardOne, flipConfig, isFlipOpeningHand, isFlipTournament, qualifyFlipFlights, runFlipFlight } from './flip.js';

test('Flip & Go isolates the opening all-in hand', () => {
  const t = { mode: 'FLIP' };
  assert.equal(isFlipTournament(t), true);
  assert.equal(isFlipOpeningHand(t, 1), true);
  assert.equal(isFlipOpeningHand(t, 2), false);
  assert.equal(isFlipOpeningHand({ mode: 'BOUNTY' }, 1), false);
  assert.deepEqual(flipConfig, { mode: 'FLIP', openingHand: 'three-card-discard-two-boards', settlement: 'paid-go-stage' });
});

test('Flip Stage discards one of three cards, qualifies flights, and combines Go stacks', () => {
  assert.deepEqual(discardOne(['Ah', 'Ad', 'Kc'], 2), ['Ah', 'Ad']);
  const qualifiers = qualifyFlipFlights([{ winners: [{ id: 7, stack: 1200 }] }, { winners: [{ id: 7, stack: 800 }] }]);
  assert.deepEqual(combineGoStacks(qualifiers), [{ id: 7, stack: 2000 }]);
  assert.throws(() => discardOne(['Ah', 'Ad'], 0), /three cards/i);
});

test('autonomous Flip flight records discard, two boards, winners and conserved pot', () => {
  const result = runFlipFlight([{ id: 1, stack: 100 }, { id: 2, stack: 100 }, { id: 3, stack: 100 }], { rng: () => 0.1 });
  assert.equal(result.discarded.length, 3); assert.equal(result.boards.length, 2);
  assert.equal(result.boards.every((b) => b.length === 5), true);
  assert.ok(result.winners.length >= 1); assert.equal(result.winners.reduce((n, p) => n + p.stack, 0), result.pot - (result.pot % result.winners.length));
});

test('expired discard protects a pocket pair, otherwise drops the low card',async()=>{
 const {timedFlipDiscard}=await import('./flip.js');
 const cards=(...values)=>values.map(v=>({v}));
 assert.equal(timedFlipDiscard(null,cards(6,14,6)),1);
 assert.equal(timedFlipDiscard(null,cards(10,2,13)),1);
});

test('both Flip boards pay only eligible hands and return unmatched contributions', async()=>{
 const {bestHoldem,compareScores}=await import('./poker.js');
 const result=runFlipFlight([{id:'a',stack:11},{id:'b',stack:9},{id:'c',stack:3}],{rng:()=>0.47});
 assert.deepEqual(result.returns,[{key:'a',amount:2}]);
 assert.equal(result.winners.reduce((n,p)=>n+p.stack,0),23);
 for(let i=0;i<2;i++){
   const gains=result.gains.filter(p=>p.board===i);
   assert.equal(gains.reduce((s,p)=>s+p.amount,0),i===0?11:10);
   const s=result.seats.map(p=>bestHoldem(p.hole,result.boards[i]).score);
   const main=gains[0];assert.ok(s.every(sc=>compareScores(s[result.seats.findIndex(p=>p.id===main.id)],sc)>=0));
 }
});

test('heads-up Flip settles the entire contested pot on one board', () => {
  const result = runFlipFlight([{id:1,stack:101},{id:2,stack:100}],{rng:()=>0.47});
  assert.equal(result.boards.length,1);
  assert.deepEqual(result.returns,[{key:1,amount:1}]);
  assert.equal(result.gains.reduce((n,g)=>n+g.amount,0),200);
});
