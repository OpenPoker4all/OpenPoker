import test from 'node:test';
import assert from 'node:assert/strict';
import { combineGoStacks, resolveFlipBoards } from './flip.js';
import { flipBonus } from './flip-bonus.js';

const cards = text => text.split(' ').map(([r, s]) => ({ r, s, v: '23456789TJQKA'.indexOf(r) + 2 }));
const settle = (stacks, hands, board) => resolveFlipBoards(
  stacks.map((stack, i) => ({ id: i + 1, stack, hole: cards(hands[i]) })),
  [cards(board)], []
);
const stacks = result => [1, 2].map(id => result.winners.find(p => p.id === id)?.stack ?? 0);

test('observed repeated qualifiers combine B/D/E chips into the source Go stacks', () => {
  // Anonymous IDs correspond to source matches B37k+E39k, D28k+E30k,
  // B26k+D29k; all three exact totals are visible in the first Go roster.
  assert.deepEqual(combineGoStacks([
    { id: 1, stack: 37000 }, { id: 3, stack: 26000 },
    { id: 2, stack: 28000 }, { id: 3, stack: 29000 },
    { id: 1, stack: 39000 }, { id: 2, stack: 30000 },
  ]), [{ id: 1, stack: 76000 }, { id: 3, stack: 55000 }, { id: 2, stack: 58000 }]);
});

test('Stage D six-way hand pays four side pots and preserves the three recorded survivors', () => {
  // Clockwise from the dealer at top-left, then middle-left and lower-left:
  // keep actual spatial labels here because the later three-way IDs differ.
  const seats = [
    [1, 10000, 'Jh 6d'], [2, 3750, 'Jd 9d'], [3, 11000, 'Kh Th'],
    [4, 11250, '2d 2h'], [5, 8000, '7c 6c'], [6, 10000, 'Ks Qh'],
  ].map(([id, stack, hand]) => ({ id, stack, hole: cards(hand) }));
  const result = resolveFlipBoards(seats, ['7h 9h 5h 7s 5s', 'Tc Kc Ad 8h 8d'].map(cards), []);
  assert.equal(result.pot, 54000);
  assert.deepEqual(result.returns, [{ key: 4, amount: 250 }]);
  assert.deepEqual(result.winners, [
    { id: 3, stack: 31875 }, { id: 4, stack: 250 }, { id: 5, stack: 21875 },
  ]);
});

test('Stage D two-board side pots and odd chips match the next three-player deal', () => {
  // IDs 1 left, 2 lower left, 3 right. The short stack contests 750;
  // the two larger stacks contest another 43,250, with 10,000 returned.
  const result = resolveFlipBoards([
    { id: 1, stack: 31875, hole: cards('Ad Qs') },
    { id: 2, stack: 250, hole: cards('Th Tc') },
    { id: 3, stack: 21875, hole: cards('As 8d') },
  ], ['6h Ts 4s 4c 7s', 'Jd Jc 7h Ac Jh'].map(cards), []);
  assert.deepEqual(result.returns, [{ key: 1, amount: 10000 }]);
  assert.deepEqual(result.winners, [
    { id: 1, stack: 42626 }, { id: 2, stack: 375 }, { id: 3, stack: 10999 },
  ]);
});

test('Stage D later three-way flush bonus carries into the recorded heads-up stacks', () => {
  const bonus = flipBonus(cards('Ad Td 6d'), 5000);
  assert.equal(bonus, 10000);
  const result = resolveFlipBoards([
    { id: 1, stack: 42626 + bonus, hole: cards('Ad Td') },
    { id: 2, stack: 375, hole: cards('Ks 6c') },
    { id: 3, stack: 10999, hole: cards('8d 8h') },
  ], ['6h 4s 4c Qc 5d', 'Jc 4h 2c Jd 5s'].map(cards), []);
  assert.deepEqual(result.returns, [{ key: 1, amount: 41627 }]);
  assert.deepEqual(result.winners, [{ id: 1, stack: 41627 }, { id: 3, stack: 22373 }]);
});

// PLAYGG Android RO 0.05 Stage D, 2026-11-30, table 3. Anonymous seats:
// 1 = left, 2 = right. See research/tournament-audit/flip-stage-d-reference.md.
// Expectations are transcribed from subsequent source deals, not calculated
// by a second invocation of DanGG's evaluator.
test('Stage D split pot preserves the larger stack and returns unmatched chips', () => {
  const result = settle([41627, 22373], ['Ah 7h', 'Ac 6d'], '8s 8c 9s Jc 4d');
  assert.equal(result.pot, 64000); // engine total includes the unmatched return
  assert.equal(result.gains.reduce((n, g) => n + g.amount, 0), 44746);
  assert.deepEqual(result.returns, [{ key: 1, amount: 19254 }]);
  assert.deepEqual(stacks(result), [41627, 22373]);
});

test('Stage D consecutive heads-up hands include a later flush bonus and sole qualifier', () => {
  const first = settle([41627, 22373], ['Qs 7s', '5s 4c'], '7d 8s 6h Tc 6c');
  assert.deepEqual(stacks(first), [19254, 44746]);

  // Source shows Kc Jc 9c, BONUS x2 and an explicit 2,000-chip award.
  // This proves this award; it does not independently expose the purchase receipt.
  const bonus = flipBonus(cards('Kc Jc 9c'), 1000);
  assert.equal(bonus, 2000);
  const second = settle([19254, 44746 + bonus], ['As Qd', 'Kc Jc'], '6s 4h 7d 5d Tc');
  assert.equal(second.pot, 66000);
  assert.equal(second.gains.reduce((n, g) => n + g.amount, 0), 38508);
  assert.deepEqual(second.returns, [{ key: 2, amount: 27492 }]);
  assert.deepEqual(stacks(second), [38508, 27492]);

  const final = settle(stacks(second), ['Js 6c', 'Ac Ks'], '4s Jd 3s Qh 2s');
  assert.equal(final.pot, 66000);
  assert.equal(final.gains.reduce((n, g) => n + g.amount, 0), 54984);
  assert.deepEqual(final.returns, [{ key: 1, amount: 11016 }]);
  assert.deepEqual(final.winners, [{ id: 1, stack: 66000 }]);
});
