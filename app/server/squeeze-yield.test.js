// The card squeeze hides the action bar; on the viewer's own turn it must hand the
// clock back before the decision window gets short, so the player never times out
// while peeling cards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SQUEEZE_YIELD_SECONDS, squeezeShouldYield } from '../src/game/turnClock.ts';

test('keeps squeezing when it is not the viewer\'s turn', () => {
  assert.equal(squeezeShouldYield({ myTurn: false, secondsLeft: 2 }), false);
});

test('keeps squeezing while the viewer still has plenty of time', () => {
  assert.equal(squeezeShouldYield({ myTurn: true, secondsLeft: SQUEEZE_YIELD_SECONDS + 1 }), false);
});

test('yields once the viewer\'s own clock reaches the yield threshold', () => {
  assert.equal(SQUEEZE_YIELD_SECONDS, 10);
  assert.equal(squeezeShouldYield({ myTurn: true, secondsLeft: SQUEEZE_YIELD_SECONDS }), true);
  assert.equal(squeezeShouldYield({ myTurn: true, secondsLeft: 0 }), true);
});

test('does not yield on an unknown clock', () => {
  assert.equal(squeezeShouldYield({ myTurn: true, secondsLeft: null }), false);
});
