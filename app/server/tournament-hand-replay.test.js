// The hand replay rebuilds knockouts and finishing order from saved hands alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { replayTournament } from './tournament-hand-replay.js';

const hand = (no, players, winners) => ({ hand_no: no, table_id: 't1', players: JSON.stringify(players), result: JSON.stringify({ winners }) });
const p = (id, stack, totalBet, folded = false) => ({ id, stack, totalBet, folded });

test('a main-pot winner gets the knockout, not the side-pot winner who covered', () => {
  // 3 is short (100) and loses; 1 wins the main pot, 2 wins the side pot between 1 and 2.
  const r = replayTournament([
    hand(1, [p(1, 300, 400), p(2, 900, 400), p(3, 0, 100), p(4, 500, 0, true)], [{ id: 1, amount: 300, potIndex: 0 }, { id: 2, amount: 600, potIndex: 1 }]),
    hand(2, [p(1, 0, 300), p(2, 1500, 300), p(4, 500, 0, true)], [{ id: 2, amount: 600, potIndex: 0 }]),
    hand(3, [p(2, 2000, 500), p(4, 0, 500)], [{ id: 2, amount: 1000, potIndex: 0 }]),
  ]);
  assert.deepEqual(r.knockouts.map((k) => [k.bustedId, k.winners]), [[3, [1]], [1, [2]], [4, [2]]]);
  assert.deepEqual(r.places, [2, 4, 1, 3]);
});

test('two players out in one hand: the bigger starting stack finishes higher; a split pot shares the knockout', () => {
  const r = replayTournament([
    hand(1, [p(1, 1200, 600), p(2, 0, 200), p(3, 0, 600)], [{ id: 1, amount: 600, potIndex: 0 }, { id: 1, amount: 800, potIndex: 1 }]),
  ]);
  assert.deepEqual(r.places, [1, 3, 2]);
  const s = replayTournament([hand(1, [p(1, 700, 500), p(2, 700, 500), p(3, 0, 200)], [{ id: 1, amount: 300, potIndex: 0 }, { id: 2, amount: 300, potIndex: 0 }, { id: 1, amount: 300, potIndex: 1 }, { id: 2, amount: 300, potIndex: 1 }]),
    hand(2, [p(1, 1400, 700), p(2, 0, 700)], [{ id: 1, amount: 1400, potIndex: 0 }])]);
  assert.deepEqual(s.knockouts[0].winners, [1, 2]);
});

test('a player who busts and comes back is placed by their last bust only', () => {
  const r = replayTournament([
    hand(1, [p(1, 2000, 1000), p(2, 0, 1000)], [{ id: 1, amount: 2000, potIndex: 0 }]),
    hand(2, [p(1, 3000, 1000), p(2, 0, 1000)], [{ id: 1, amount: 2000, potIndex: 0 }]),
  ]);
  assert.equal(r.knockouts.length, 2);
  assert.deepEqual(r.places, [1, 2]);
});

test('equal stacks out in one hand: the seat nearer after the button finishes higher', () => {
  const players = [{ id: 1, seat: 0, stack: 3000, totalBet: 1000, folded: false }, { id: 2, seat: 1, stack: 0, totalBet: 1000, folded: false }, { id: 3, seat: 2, stack: 0, totalBet: 1000, folded: false }];
  const r = replayTournament([{ hand_no: 1, table_id: 't', players, result: { winners: [{ id: 1, amount: 3000, potIndex: 0 }] }, meta: { button: 1, tableSeats: 6 } }]);
  // Button on seat 1: seat 2 is first after it, seat 1 (the button) is last.
  assert.deepEqual(r.places, [1, 3, 2]);
});

test('the big blind ante counts toward the starting stack when equal stacks bust together', () => {
  // The acceptance flake: three 1,000 stacks out in hand 1 of a BB-ante event. The big blind's
  // ante is not in totalBet (980), so the replay ranked it last while the server, correctly,
  // saw three equal stacks and ranked them by seat.
  const players = [{ ...p(8, 0, 1000), seat: 0 }, { ...p(6, 4000, 1000), seat: 1 }, { ...p(7, 0, 980), seat: 2 }, { ...p(5, 0, 1000), seat: 3 }];
  const r = replayTournament([{ ...hand(1, players, [{ id: 6, amount: 4000, potIndex: 0 }]), meta: JSON.stringify({ button: 0, tableSeats: 6, bbAnte: { id: 7, amount: 20 } }) }]);
  assert.deepEqual(r.places, [6, 7, 5, 8]);
});

test('a dead table ante counts too, and a big blind who only posted it is out', () => {
  // GG 'bb' ante mode: the ante goes to a dead pot, recorded as meta.deadAnte.
  const players = [{ ...p(5, 0, 1000), seat: 2 }, { ...p(6, 4000, 1000), seat: 3 }, { ...p(7, 0, 980), seat: 4 }, { ...p(8, 0, 1000), seat: 5 }];
  const r = replayTournament([{ ...hand(1, players, [{ id: 6, amount: 4000, potIndex: 0 }]), meta: JSON.stringify({ button: 2, tableSeats: 6, deadAnte: { id: 7, amount: 20 } }) }]);
  assert.deepEqual(r.places, [6, 7, 8, 5], 'equal stacks rank by seat after the button');
  const short = replayTournament([{ ...hand(1, [{ ...p(1, 990, 10), seat: 0 }, { ...p(2, 0, 0), seat: 1 }], [{ id: 1, amount: 20, potIndex: 0 }]), meta: JSON.stringify({ button: 0, tableSeats: 6, deadAnte: { id: 2, amount: 10 } }) }]);
  assert.deepEqual(short.places, [1, 2], 'the ante was all they had');
});

test('a satellite can stop with as many players left as it has seats', () => {
  // Two out in the first hand leave the two seat winners: the event ends with both still in.
  const players = [{ ...p(6, 60, 1000), seat: 0 }, { ...p(8, 0, 1000), seat: 1 }, { ...p(5, 3940, 980), seat: 2 }, { ...p(7, 0, 1000), seat: 5 }];
  const hands = [{ ...hand(1, players, [{ id: 5, amount: 3000, potIndex: 0 }, { id: 6, amount: 60, potIndex: 0 }]), meta: JSON.stringify({ button: 0, tableSeats: 6, deadAnte: { id: 5, amount: 20 } }) }];
  assert.throws(() => replayTournament(hands), /expected 1 to 1 players left/);
  const r = replayTournament(hands, { maxSurvivors: 2 });
  assert.deepEqual(r.places.slice(0, 2).sort(), [5, 6]);
  assert.deepEqual(r.places.slice(2), [8, 7], 'the busts rank by seat after the button');
});
