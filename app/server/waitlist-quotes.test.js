// A player who joins a full table's waiting list from a Club card keeps the rake they were quoted:
// the seat offer opens the plain table link, so the server holds the quote for that seat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as waitlist from './waitlist.js';
import { createWaitlistQuotes, readQuote, waitsFor } from './waitlist-quotes.js';

const TABLE = 'club-cash-1';

test('a quote is read as a seat request carries it, and an unreadable one is none', () => {
  assert.deepEqual(readQuote({ percent: 3, cap: 200 }), { percent: 3, cap: 200 });
  assert.deepEqual(readQuote({ percent: '4', cap: '0', from: 'table' }), { percent: 4, cap: 0, from: 'table' });
  assert.deepEqual(readQuote({ percent: 0 }), { percent: 0, cap: 0 }, 'a no-rake quote stays');
  for (const bad of [null, undefined, {}, { percent: 'x' }, { percent: -1, cap: 0 }, { percent: 2, cap: -5 }]) assert.equal(readQuote(bad), null);
});

test('a player waits for a table while queued for it or holding a seat offered from its queue', () => {
  const queued = waitlist.join(waitlist.createWaitlist(), 7, { tableId: TABLE }).state;
  assert.equal(waitsFor(queued, TABLE, 7), true);
  assert.equal(waitsFor(queued, TABLE, 8), false);
  assert.equal(waitsFor(queued, 'another-table', 7), false);
  const offered = waitlist.offer(queued, TABLE, 2, 1000).state;
  assert.deepEqual(offered.queues, {}, 'the offer takes the player out of the queue');
  assert.equal(waitsFor(offered, TABLE, 7), true, 'holding the offered seat still counts');
  const seated = waitlist.accept(offered, 7, TABLE, 1500).state;
  assert.equal(waitsFor(seated, TABLE, 7), false);
});

test('the quote is kept while the player waits, survives a restart, and goes once they stop waiting', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const quotes = createWaitlistQuotes(db);
  assert.deepEqual(quotes.remember(TABLE, 7, { percent: 3, cap: 200 }), { percent: 3, cap: 200 });
  assert.equal(quotes.remember(TABLE, 8, { percent: 'nope' }), null);
  quotes.remember(TABLE, 9, { percent: 5, cap: 300, from: 'table' });
  assert.deepEqual(quotes.quoteFor(TABLE, 7), { percent: 3, cap: 200 });
  assert.deepEqual(quotes.quoteFor(TABLE, 9), { percent: 5, cap: 300, from: 'table' });
  assert.equal(quotes.quoteFor(TABLE, 8), null);
  quotes.remember(TABLE, 7, { percent: 2, cap: 100 });
  assert.deepEqual(quotes.quoteFor(TABLE, 7), { percent: 2, cap: 100 }, 'a newer quote replaces the older one');

  assert.deepEqual(createWaitlistQuotes(db).quoteFor(TABLE, 7), { percent: 2, cap: 100 }, 'kept across a restart');
  const state = waitlist.join(waitlist.createWaitlist(), 7, { tableId: TABLE }).state;
  quotes.prune((tableId, userId) => waitsFor(state, tableId, userId));
  assert.deepEqual(quotes.quoteFor(TABLE, 7), { percent: 2, cap: 100 }, 'still waiting');
  assert.equal(quotes.quoteFor(TABLE, 9), null, 'no longer waiting');
  quotes.prune(() => false);
  assert.equal(quotes.quoteFor(TABLE, 7), null);
});
