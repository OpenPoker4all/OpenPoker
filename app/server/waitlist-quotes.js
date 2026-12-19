// SPDX-License-Identifier: AGPL-3.0-only
import { tableQueue } from './waitlist.js';

/**
 * The rake a player was quoted when they joined a full cash table's waiting list.
 * The seat offer opens the plain table link, so the server keeps the quote: taking the held seat
 * is checked against it, as a seat request carrying the quote would be. A quote is kept only while
 * its player still waits for that table, in its queue or holding a seat offered from it.
 */
export function ensureWaitlistQuoteTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS waitlist_rake_quotes (
    table_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    percent REAL NOT NULL,
    cap REAL NOT NULL DEFAULT 0,
    from_table INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (table_id, user_id)
  )`);
}

/** A quote as a seat request carries it ({ percent, cap, from? }), or null when it cannot be read. */
export function readQuote(quote) {
  const percent = Number(quote?.percent), cap = Number(quote?.cap ?? 0);
  if (!Number.isFinite(percent) || !Number.isFinite(cap) || percent < 0 || cap < 0) return null;
  return quote.from === 'table' ? { percent, cap, from: 'table' } : { percent, cap };
}

/** Whether the player waits for this table: in its own queue, or holding a seat offered from it. */
export function waitsFor(state, tableId, userId) {
  const queueKey = tableQueue(tableId);
  return (state.queues[queueKey] || []).includes(userId)
    || state.offers.some((o) => o.tableId === tableId && o.userId === userId && o.queueKey === queueKey);
}

export function createWaitlistQuotes(db) {
  ensureWaitlistQuoteTable(db);
  const upsert = db.prepare(`INSERT INTO waitlist_rake_quotes (table_id, user_id, percent, cap, from_table) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(table_id, user_id) DO UPDATE SET percent = excluded.percent, cap = excluded.cap, from_table = excluded.from_table`);
  const find = db.prepare('SELECT percent, cap, from_table FROM waitlist_rake_quotes WHERE table_id = ? AND user_id = ?');
  const all = db.prepare('SELECT table_id, user_id FROM waitlist_rake_quotes');
  const drop = db.prepare('DELETE FROM waitlist_rake_quotes WHERE table_id = ? AND user_id = ?');
  return Object.freeze({
    /** Keeps the quote a player joined the queue with; an unreadable quote keeps nothing. */
    remember(tableId, userId, quote) {
      const read = readQuote(quote);
      if (read) upsert.run(String(tableId), Number(userId), read.percent, read.cap, read.from === 'table' ? 1 : 0);
      return read;
    },
    quoteFor(tableId, userId) {
      const row = find.get(String(tableId), Number(userId));
      if (!row) return null;
      const quote = { percent: Number(row.percent), cap: Number(row.cap) };
      return row.from_table ? { ...quote, from: 'table' } : quote;
    },
    /** Drops the quotes of players who no longer wait for their table. */
    prune(isWaiting) {
      for (const row of all.all()) {
        if (!isWaiting(row.table_id, Number(row.user_id))) drop.run(row.table_id, row.user_id);
      }
    },
  });
}
