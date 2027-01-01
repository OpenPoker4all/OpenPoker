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

test('desktop and mobile table clocks show the active break, frozen pause and hands left', async () => {
  const { PokerTable } = await import('./table.js');
  const { infoBoxRows } = await import('../src/lib/tournamentInfoBox.ts');
  const now = Date.now();
  const table = new PokerTable({ id: 'clock', name: 'Clock', game: 'holdem', seats: 6, sb: 50, bb: 100,
    tournament: { level: 1, levelStartedAt: now, blindEvery: 8, breakAnchor: now - 56 * MINUTE, break_every_min: 60, break_len_min: 5 } });
  const snapshot = () => table.snapshotFor().tournament;
  const display = time => infoBoxRows(snapshot(), time, undefined, String).clock;
  assert.equal(snapshot().breakUntil, now + 4 * MINUTE);
  assert.equal(snapshot().nextBreakAt, null);
  table.tournament.break_every_min = 0;
  Object.assign(table.tournament, { adminPaused: true, adminPausedAt: now + 2 * MINUTE });
  assert.equal(display(now + 9 * MINUTE), 'Paused · 06:00');
  Object.assign(table.tournament, { adminPaused: false, levelEveryHands: 10, levelHandBase: 40 });
  table.handNo = 49;
  assert.equal(snapshot().nextBlindAt, null);
  assert.equal(display(now), '1 hand');
  table.handNo++;
  assert.equal(display(now), '10 hands');
});
