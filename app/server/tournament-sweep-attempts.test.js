// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSweepAttempts } from './tournament-sweep-attempts.js';

const refusal = (code) => Object.assign(new Error(`refused: ${code}`), { status: 402, code });

test('an event whose step fails does not stop the events after it', () => {
  const reports = [];
  const { attempt } = createSweepAttempts({ report: (...line) => reports.push(line) });
  const done = [];
  const step = (id) => () => { if (id === 'unpaid') throw refusal('membership_required'); done.push(id); };

  const results = ['first', 'unpaid', 'last'].map((id) => attempt(id, step(id)));

  assert.deepEqual(results, [true, false, true]);
  assert.deepEqual(done, ['first', 'last']);
  assert.equal(reports.length, 1);
  assert.deepEqual(reports[0].slice(0, 2), ['tournament sweep: event deferred', 'unpaid']);
  assert.equal(reports[0][2].code, 'membership_required');
});

test('a stuck event is reported once per reason, not on every sweep', () => {
  const reports = [];
  const { attempt } = createSweepAttempts({ report: (...line) => reports.push(line) });
  let reason = 'membership_required';
  const step = () => { if (reason) throw refusal(reason); };

  attempt('stuck', step); attempt('stuck', step); attempt('stuck', step);
  assert.equal(reports.length, 1, 'three sweeps, one report');

  reason = 'insufficient_credit';
  attempt('stuck', step);
  assert.equal(reports.length, 2, 'a new reason is reported');

  attempt('other', () => { throw new Error('no code'); });
  assert.equal(reports.at(-1)[2].message, 'no code', 'an unexpected failure is reported whole');
});

test('a sweep in which the event did nothing does not make its old reason news again', () => {
  const reports = [];
  const { attempt, forgetExcept } = createSweepAttempts({ report: (...line) => reports.push(line) });
  let reason = 'insufficient_credit';
  const step = () => { if (reason) throw refusal(reason); };
  const sweep = () => { attempt('waiting', step); forgetExcept(['waiting']); };

  sweep();
  reason = ''; // this sweep the event was not ready: nothing started, nothing failed
  sweep();
  reason = 'insufficient_credit';
  sweep();

  assert.equal(reports.length, 1, 'the same reason on the same waiting event is one report');
});

test('an event that has left the sweep is forgotten', () => {
  const reports = [];
  const { attempt, forgetExcept } = createSweepAttempts({ report: (...line) => reports.push(line) });
  const fail = () => { throw refusal('membership_required'); };

  attempt('gone', fail); attempt('kept', fail);
  forgetExcept(['kept']); // 'gone' started or was cancelled: it is no longer registering
  attempt('gone', fail); attempt('kept', fail);

  assert.deepEqual(reports.map((line) => line[1]), ['gone', 'kept', 'gone']);
});

test('the scheduler runs every event\'s whole step in isolation: rotation, house, cancel and start', () => {
  const server = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /const scheduledEvents = createSweepAttempts\(\);/);
  assert.match(server, /for \(const t of rows\) scheduledEvents\.attempt\(t\.id, \(\) => sweepScheduledEvent\(t, now\)\);\n\s+scheduledEvents\.forgetExcept\(rows\.map\(\(t\) => t\.id\)\);/);
  const step = server.slice(server.indexOf('function sweepScheduledEvent(t, now) {'), server.indexOf('const scheduledEvents = createSweepAttempts();'));
  assert.match(step, /rotation\.fillDue\(t,now\);/, 'rotation preparation');
  assert.match(step, /if \(isHouseEvent\(t\)\) \{ applyHouseEvent\(t\); return; \}/, 'house events');
  assert.match(step, /cancelUnderfilledTournament\(t, now\);\s+return;/, 'underfilled cancellation');
  assert.match(step, /if \(ready\) startTournament\(t\);/, 'organizer event start');
  assert.doesNotMatch(step, /\bcontinue\b/, 'the step returns, it is no longer a loop body');
});

// With no rotation event running, the sweep tries the pending coverage event once more after the loop.
test('a pending rotation coverage event that still cannot fill does not stop the upkeep after it', () => {
  const reports = [];
  const { attempt, forgetExcept } = createSweepAttempts({ report: (...line) => reports.push(line) });
  const fill = () => { throw new Error('no bots to seat'); };
  const upkeep = [];

  attempt('play-rotation-cover-1', fill); // its turn in the loop
  forgetExcept(['play-rotation-cover-1']);
  const retried = attempt('play-rotation-cover-1', fill); // the coverage retry
  upkeep.push('ran');

  assert.equal(retried, false, 'the retry fails without throwing');
  assert.deepEqual(upkeep, ['ran']);
  assert.equal(reports.length, 1, 'failing twice in one sweep for the same reason is one report');
});

test('the scheduler retries the rotation coverage event through the same isolating call', () => {
  const server = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /if\(coverage\.created\|\|coverage\.reason==='pending'\) scheduledEvents\.attempt\(coverage\.id, \(\) => startRotationCoverage\(coverage\.id, now\)\);/);
  const retry = server.slice(server.indexOf('function startRotationCoverage(eventId, now) {'), server.indexOf('const scheduledEvents = createSweepAttempts();'));
  assert.match(retry, /rotation\.fillDue\(t,now\);\s+startTournament\(/);
  // Every rotation fill sits in a function the sweep runs in isolation: the event's step and this retry.
  const sweep = server.slice(server.indexOf('const scheduledEvents = createSweepAttempts();'));
  assert.doesNotMatch(sweep, /rotation\.fillDue\(/);
  assert.equal(server.match(/rotation\.fillDue\(/g).length, 2);
});
