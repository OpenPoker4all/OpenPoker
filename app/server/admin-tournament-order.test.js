// The Admin tournament list: running first, then the next to start, then the latest past events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { inAdminOrder } from '../src/lib/tournamentOrder.ts';

const event = (id, status, day) => ({ id, status, start_at: day ? `2026-12-${day}T10:00:00.000Z` : null });

test('running events come first, then the soonest to start, then the latest finished', () => {
  const events = [
    event('old', 'completed', '01'), event('later', 'registering', '31'), event('recent', 'completed', '29'),
    event('live', 'running', '30'), event('soon', 'registering', '30'), event('cancelled', 'cancelled', '28'),
  ];
  assert.deepEqual(inAdminOrder(events).map((e) => e.id), ['live', 'soon', 'later', 'recent', 'cancelled', 'old']);
  assert.equal(events[0].id, 'old', 'the given list is left as it was');
});

test('an event without a start time does not break the order', () => {
  assert.deepEqual(inAdminOrder([event('none', 'completed'), event('dated', 'completed', '02')]).map((e) => e.id), ['dated', 'none']);
});
