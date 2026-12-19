// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createStartAttempts } from './tournament-start-attempts.js';

const refusal = (code) => Object.assign(new Error(`refused: ${code}`), { status: 402, code });

test('an event that cannot start does not stop the events after it', () => {
  const reports = [];
  const attempt = createStartAttempts({ report: (...line) => reports.push(line) });
  const started = [];
  const start = (id) => () => { if (id === 'unpaid') throw refusal('membership_required'); started.push(id); return true; };

  const results = ['first', 'unpaid', 'last'].map((id) => attempt(id, start(id)));

  assert.deepEqual(results, [true, false, true]);
  assert.deepEqual(started, ['first', 'last']);
  assert.equal(reports.length, 1);
  assert.deepEqual(reports[0].slice(0, 2), ['tournament start deferred', 'unpaid']);
  assert.equal(reports[0][2].code, 'membership_required');
});

test('a stuck event is reported once per reason, not on every sweep', () => {
  const reports = [];
  const attempt = createStartAttempts({ report: (...line) => reports.push(line) });
  let reason = 'membership_required';
  const start = () => { if (reason) throw refusal(reason); return true; };

  attempt('stuck', start); attempt('stuck', start); attempt('stuck', start);
  assert.equal(reports.length, 1, 'three sweeps, one report');

  reason = 'insufficient_credit';
  attempt('stuck', start);
  assert.equal(reports.length, 2, 'a new reason is reported');

  reason = '';
  assert.equal(attempt('stuck', start), true);
  reason = 'insufficient_credit';
  attempt('stuck', start);
  assert.equal(reports.length, 3, 'reported again after a start had succeeded');

  attempt('other', () => { throw new Error('no code'); });
  assert.equal(reports.at(-1)[2].message, 'no code', 'an unexpected failure is reported whole');
});

test('the scheduler starts each due organizer event through the isolating step', () => {
  const server = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /const attemptScheduledStart = createStartAttempts\(\);/);
  assert.match(server, /if \(ready\) attemptScheduledStart\(t\.id, \(\) => startTournament\(t\)\);/);
  assert.doesNotMatch(server, /if \(ready\) startTournament\(t\);/);
});
