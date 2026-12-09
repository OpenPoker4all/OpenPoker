// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { syncBlindClock } from './tournament-clock.js';

const MINUTE = 60000;

test('a timed level advances on the wall clock', () => {
  const start = 1_800_000_000_000;
  const t = { level: 8, blindEvery: 10, levelStartedAt: start };
  assert.equal(syncBlindClock(t, start + 11 * MINUTE), 9);
});

test('a hand-based level ignores the wall clock however long its hands take', () => {
  const start = 1_800_000_000_000;
  const t = { level: 8, blindEvery: 10, levelStartedAt: start, levelEveryHands: 10, levelHandBase: 100, levelBase: 8 };
  assert.equal(syncBlindClock(t, start + 11 * MINUTE), 8);
  assert.equal(syncBlindClock(t, start + 600 * MINUTE), 8);
  assert.equal(t.level, 8);
  assert.equal(t.levelStartedAt, start);
});

test('a GG-curve event has no start-relative break: its room holds the synchronized one', async () => {
  const { breakState } = await import('./tournament-clock.js');
  const start = 1_800_000_000_000;
  const legacy = { break_every_min: 60, break_len_min: 5, breakAnchor: start };
  assert.equal(breakState(legacy, start + 57 * MINUTE).onBreak, true, 'a legacy event breaks 55 minutes after its start');
  const gg = { ...legacy, payoutCurve: 'gg' };
  assert.deepEqual(breakState(gg, start + 57 * MINUTE), { onBreak: false, nextBreakAt: null, breakEndsAt: null });
});
