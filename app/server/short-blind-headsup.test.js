// A big blind all-in for less than the small blind leaves the small blind nothing to call:
// the hand runs out to showdown instead of asking (and auto-folding) the small blind.
// Before, two absent tournament players heads-up swapped the blinds back and forth by
// folding to each other's short all-in for ever.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';

function shortBlindTable() {
  const t = new PokerTable({ id: 't', name: 't', game: 'holdem', seats: 2, sb: 50, bb: 100, min_buyin: 10, max_buyin: 100000, rakePercent: 0 });
  t.saveHand = () => {}; t.botAct = () => {};
  t.nextHandAt = Date.now() + 1e9;
  t.sit({ id: 'deep', nick: 'deep' }, 0, 1000);
  t.sit({ id: 'short', nick: 'short' }, 1, 30);
  t.button = 1; t.nextHandAt = 0; t.startHand(); // button and small blind: seat 0, big blind: seat 1
  return t;
}

test('the small blind is not asked to act against a big blind all-in for less', () => {
  const t = shortBlindTable();
  const [deep, short] = t.seats.map((s) => s.player);
  assert.equal(t.sbSeat, 0);
  assert.equal(short.allIn, true, 'the big blind posts all-in for 30');
  assert.notEqual(t.actor, 'deep', 'nothing is left for the small blind to call');
  assert.equal(deep.folded, false);
});

test('the hand reaches a showdown and the unmatched small blind comes back', () => {
  const t = shortBlindTable();
  const [deep, short] = t.seats.map((s) => s.player);
  assert.equal(t.street, 'showdown', 'the board ran out');
  assert.equal(t.pot, 60, 'the pot holds only the matched 30 from each player');
  assert.equal(deep.stack, 970, 'the unmatched 20 of the small blind came back');
  assert.equal(deep.stack + short.stack + t.pot, 1030, 'no chips lost');
});
