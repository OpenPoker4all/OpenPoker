// An event whose start passes with nobody registered stayed "registering" forever: on
// 2026-12-06 live still listed "Short Deck Bounty · Play Money" (start 2026-12-05 05:17, 0
// entrants). An empty event six hours past its start is retired (cancelled and hidden); no money is
// involved, so nothing is refunded. Events with entrants keep waiting for an admin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STALE_EMPTY_EVENT_MS, isStaleEmptyEvent } from './stale-empty-event.js';

const HOUR = 3600 * 1000;
const NOW = Date.parse('2026-12-06T12:00:00Z');
const event = (over = {}) => ({ id: 'play-short-deck-bounty', status: 'registering', entrants: 0, start_at: new Date(NOW - 31 * HOUR).toISOString(), phase_type: '', ruleset: 'play_short_deck_pko', ...over });

test('an empty event six hours past its start is stale', () => {
  assert.equal(STALE_EMPTY_EVENT_MS, 6 * HOUR);
  assert.equal(isStaleEmptyEvent(event(), NOW), true);
  assert.equal(isStaleEmptyEvent(event({ start_at: new Date(NOW - 6 * HOUR - 1).toISOString() }), NOW), true);
});

test('recent, future, occupied or non-registering events are left alone', () => {
  assert.equal(isStaleEmptyEvent(event({ start_at: new Date(NOW - 5 * HOUR).toISOString() }), NOW), false);
  assert.equal(isStaleEmptyEvent(event({ start_at: new Date(NOW + HOUR).toISOString() }), NOW), false);
  assert.equal(isStaleEmptyEvent(event({ entrants: 1 }), NOW), false);
  assert.equal(isStaleEmptyEvent(event({ status: 'running' }), NOW), false);
  assert.equal(isStaleEmptyEvent(event({ start_at: 'not a date' }), NOW), false);
  assert.equal(isStaleEmptyEvent(null, NOW), false);
});

test('a final phase waiting for qualifiers and Flip & Go are never retired here', () => {
  assert.equal(isStaleEmptyEvent(event({ phase_type: 'final', phase_group: 'g1' }), NOW), false);
  assert.equal(isStaleEmptyEvent(event({ ruleset: 'play_flip_go' }), NOW), false);
});

test('the scheduler retires stale empty events only while they are still empty', () => {
  const server = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /import \{ (?:\w+, )*isStaleEmptyEvent \} from '\.\/stale-empty-event\.js';/);
  assert.match(server, /const closed = db\.prepare\("UPDATE tournaments SET enabled=0,status='cancelled' WHERE id=\? AND status='registering' AND entrants=0"\)\.run\(t\.id\);\s*if \(closed\.changes\) refundSetupFee\(t\);\s*\}\);/);
});

// A Cash Chip event can hold issued tickets with 0 entrants. A bare status change left their
// chips in ticket:<id> for good (cancelEvent refuses an already-cancelled event), so a stale
// Cash Chip event goes through the same refunding cancel as an underfilled one.
test('a stale Cash Chip event is cancelled through the ticket-refunding path', () => {
  const server = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /if \(isStaleEmptyEvent\(t, now\)\) \{[\s\S]{0,400}?if \(t\.chip_economy\) \{\s*try \{ cancelUnderfilledTournament\(t, now\); \} catch \(error\) \{ console\.error\('stale Cash Chip event not cancelled', t\.id, error\); \}/);
});
