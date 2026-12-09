// The Slots page "Your best today" card: an invitation to spin (or log in) until the player has a win.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bestTodayCard } from '../src/lib/slotsBestToday.ts';

const format = (cents) => (cents / 100).toFixed(2);
const gameName = () => 'Lucky Sevens';

test('no win yet invites the first spin, never a zero amount or a dash', () => {
  assert.deepEqual(bestTodayCard({ mine: null, signedIn: true, format, gameName }), { amount: 'Ready to spin', note: 'Your first win today lands here', empty: true });
});

test('a guest is asked to log in', () => {
  assert.deepEqual(bestTodayCard({ mine: null, signedIn: false, format, gameName }), { amount: 'Log in to play', note: 'Your best win of the day lands here', empty: true });
});

test("a win shows its amount and the game it came from", () => {
  const mine = { amount: 12500, memo: 'Slots win' };
  assert.deepEqual(bestTodayCard({ mine, signedIn: true, format, gameName }), { amount: '125.00', note: 'Lucky Sevens', empty: false });
});
