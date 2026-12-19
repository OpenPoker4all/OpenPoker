// A player who joins a full table's waiting list from a Club card keeps the rake they were quoted:
// the seat offer opens the plain table link, so the wait holds the quote for that seat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as waitlist from './waitlist.js';
import { keepWaitingQuotes, quoteFor, readQuote, restoreQuotes, waitsFor, withQuote } from './waitlist-quotes.js';
import { ensureWaitlistTable, loadWaitlist, saveWaitlist } from './waitlist-store.js';

const TABLE = 'club-cash-1';
const queued = (state, userId, tableId = TABLE) => waitlist.join(state, userId, { tableId }).state;

test('a quote is read as a seat request carries it, and an unreadable one is none', () => {
  assert.deepEqual(readQuote({ percent: 3, cap: 200 }), { percent: 3, cap: 200 });
  assert.deepEqual(readQuote({ percent: '4', cap: '0', from: 'table' }), { percent: 4, cap: 0, from: 'table' });
  assert.deepEqual(readQuote({ percent: 0 }), { percent: 0, cap: 0 }, 'a no-rake quote stays');
  for (const bad of [null, undefined, {}, { percent: 'x' }, { percent: -1, cap: 0 }, { percent: 2, cap: -5 }]) assert.equal(readQuote(bad), null);
});

test('a player waits for a table while queued for it or holding a seat offered from its queue', () => {
  const state = queued(waitlist.createWaitlist(), 7);
  assert.equal(waitsFor(state, TABLE, 7), true);
  assert.equal(waitsFor(state, TABLE, 8), false);
  assert.equal(waitsFor(state, 'another-table', 7), false);
  const offered = waitlist.offer(state, TABLE, 2, 1000).state;
  assert.deepEqual(offered.queues, {}, 'the offer takes the player out of the queue');
  assert.equal(waitsFor(offered, TABLE, 7), true, 'holding the offered seat still counts');
  assert.equal(waitsFor(waitlist.accept(offered, 7, TABLE, 1500).state, TABLE, 7), false);
});

test('the quote is part of the wait: it follows the offer and goes when the wait ends', () => {
  const start = queued(queued(waitlist.createWaitlist(), 7), 9);
  const quoted = withQuote(withQuote(start, TABLE, 7, { percent: 3, cap: 200 }), TABLE, 9, { percent: 5, cap: 300, from: 'table' });
  assert.equal(withQuote(start, TABLE, 8, { percent: 'nope' }), start, 'an unreadable quote changes nothing');
  assert.deepEqual(quoteFor(quoted, TABLE, 7), { percent: 3, cap: 200 });
  assert.deepEqual(quoteFor(quoted, TABLE, 9), { percent: 5, cap: 300, from: 'table' });
  assert.equal(quoteFor(quoted, TABLE, 8), null);
  assert.deepEqual(quoteFor(withQuote(quoted, TABLE, 7, { percent: 2, cap: 100 }), TABLE, 7), { percent: 2, cap: 100 }, 'a newer quote replaces the older one');
  assert.equal(keepWaitingQuotes(quoted), quoted, 'nothing to drop: the same state');

  const offered = keepWaitingQuotes(waitlist.offer(quoted, TABLE, 2, 1000).state);
  assert.deepEqual(quoteFor(offered, TABLE, 7, 1500), { percent: 3, cap: 200 }, 'the offered seat keeps the quote');
  // Past the deadline the seat can no longer be taken, so the quote no longer counts, even before the sweep.
  const { deadline } = offered.offers[0];
  assert.deepEqual(quoteFor(offered, TABLE, 7, deadline - 1), { percent: 3, cap: 200 });
  assert.equal(waitlist.accept(offered, 7, TABLE, deadline).status, 'expired');
  assert.equal(quoteFor(offered, TABLE, 7, deadline), null, 'the same deadline rule as taking the seat');
  assert.equal(waitsFor(offered, TABLE, 7), true, 'the offer itself stays until the sweep passes the seat on');
  const seated = keepWaitingQuotes(waitlist.accept(offered, 7, TABLE, 1500).state);
  assert.equal(quoteFor(seated, TABLE, 7), null);
  assert.deepEqual(Object.keys(seated.quotes[`t:${TABLE}`]), ['9'], 'only the seated player\'s quote goes');
  const left = keepWaitingQuotes(waitlist.leave(seated, 9, `t:${TABLE}`).state);
  assert.deepEqual(left.quotes, {});
  // Leaving and joining again is a new wait, with no quote unless the new join brings one.
  assert.equal(quoteFor(keepWaitingQuotes(queued(left, 9)), TABLE, 9), null);
});

test('a place and its quote are saved in one row and read back together', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  ensureWaitlistTable(db);
  const state = withQuote(queued(waitlist.createWaitlist(), 7), TABLE, 7, { percent: 3, cap: 200 });
  saveWaitlist(db, state);
  const stored = JSON.parse(db.prepare('SELECT state FROM waitlist_state WHERE id = 1').get().state);
  assert.deepEqual(stored.queues, { [`t:${TABLE}`]: [7] });
  assert.deepEqual(stored.quotes, { [`t:${TABLE}`]: { 7: { percent: 3, cap: 200 } } });
  assert.deepEqual(quoteFor(loadWaitlist(db), TABLE, 7), { percent: 3, cap: 200 }, 'kept across a restart');

  // An offer held at shutdown comes back as the head of its queue, with its quote.
  saveWaitlist(db, waitlist.offer(state, TABLE, 1, 1000).state, 1000);
  assert.deepEqual(quoteFor(loadWaitlist(db), TABLE, 7), { percent: 3, cap: 200 });
});

test('an offer that had expired when the list was saved brings back neither its place nor its quote', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  ensureWaitlistTable(db);
  let state = queued(queued(waitlist.createWaitlist(), 7), 9);
  state = withQuote(withQuote(state, TABLE, 7, { percent: 3, cap: 200 }), TABLE, 9, { percent: 2, cap: 100 });
  state = waitlist.offer(state, TABLE, 1, 1000).state;
  const { deadline } = state.offers[0];
  saveWaitlist(db, state, deadline);
  const back = loadWaitlist(db);
  assert.equal(quoteFor(back, TABLE, 7), null, 'the expired offer\'s quote is gone');
  assert.deepEqual(quoteFor(back, TABLE, 9), { percent: 2, cap: 100 }, 'the player still queued keeps theirs');
  saveWaitlist(db, state, deadline - 1);
  assert.deepEqual(quoteFor(loadWaitlist(db), TABLE, 7), { percent: 3, cap: 200 }, 'an offer open when saved comes back with its quote');
});

test('a row saved by a server without quotes brings none back, so no quote outlives a changed wait', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  ensureWaitlistTable(db);
  saveWaitlist(db, withQuote(queued(waitlist.createWaitlist(), 7), TABLE, 7, { percent: 3, cap: 200 }));
  // The older server: the player left and joined again without a quote, and it saved the row its way.
  db.prepare('UPDATE waitlist_state SET state = ? WHERE id = 1').run(JSON.stringify({ queues: { [`t:${TABLE}`]: [7] }, offers: [] }));
  assert.equal(quoteFor(loadWaitlist(db), TABLE, 7), null);
});

test('saved quotes are read back only for players still waiting, and only when readable', () => {
  const state = queued(waitlist.createWaitlist(), 7);
  const restored = restoreQuotes(state, {
    [`t:${TABLE}`]: { 7: { percent: 3, cap: 200 }, 8: { percent: 4, cap: 0 } },
    't:other': { 7: { percent: 1, cap: 10 } },
    'g:group': { 7: { percent: 1, cap: 10 } },
    [`t:${TABLE}x`]: 'nonsense',
  });
  assert.deepEqual(restored.quotes, { [`t:${TABLE}`]: { 7: { percent: 3, cap: 200 } } });
  assert.deepEqual(restoreQuotes(state, { [`t:${TABLE}`]: { 7: { percent: 'x' } } }).quotes, {});
  assert.deepEqual(restoreQuotes(state, undefined).quotes, {});
});
