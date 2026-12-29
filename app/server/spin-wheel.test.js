// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { SPIN_MULTIPLIERS } from './spin.js';
import { SPIN_WHEEL_MULTIPLIERS, slicePath, wheelTurn } from '../src/lib/spinWheel.ts';

test('the prize wheel has one slice for every multiplier the server can draw', () => {
  assert.deepEqual([...SPIN_WHEEL_MULTIPLIERS].sort((a, b) => a - b), [...SPIN_MULTIPLIERS].sort((a, b) => a - b));
});

test('the wheel always stops with the drawn multiplier under the pointer', () => {
  SPIN_WHEEL_MULTIPLIERS.forEach((multiplier, slice) => {
    const turn = wheelTurn(multiplier);
    assert.ok(turn >= 3 * 360, 'it turns several times');
    assert.equal((turn + slice * (360 / SPIN_WHEEL_MULTIPLIERS.length)) % 360, 0);
  });
  assert.equal(wheelTurn(7), null, 'an unknown multiplier is shown without pretending to land on a slice');
  assert.match(slicePath(100), /^M0 0L-38\.\d+ -92\.\d+A100 100/);
});
