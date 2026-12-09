import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveFlipBoards } from './flip.js';

const cards = text => text.split(' ').map(([r,s]) => ({r,s,v:'23456789TJQKA'.indexOf(r)+2}));

// PLAYGG Android RO, 30 Nov 2026 17:45, Stage F table 8.
// Opening and subsequent deal balances include posted blinds/antes.
// Anonymous IDs: top, upper-left, middle-right, bottom.
// Expectations come from source's next deal, not DanGG's evaluator.
test('observed Stage F two boards preserve a return, a tie and three next-deal stacks', () => {
  const seats = [
    [1,6000,'Ad 7c'], [2,14000,'As Td'],
    [3,4000,'6s 6h'], [4,4000,'Js Th'],
  ].map(([id,stack,hole]) => ({id,stack,hole:cards(hole)}));
  const result = resolveFlipBoards(seats, [
    '2s 9s Qh Qs 3c', 'Kd 7d 9h 2d 8d',
  ].map(cards), []);
  assert.equal(result.pot,28000);
  assert.deepEqual(result.returns,[{key:2,amount:8000}]);
  assert.deepEqual(result.winners,[
    {id:1,stack:10000}, {id:2,stack:10000}, {id:3,stack:8000},
  ]);
  assert.equal(result.gains.reduce((sum,g)=>sum+g.amount,0),20000);
});
