// SPDX-License-Identifier: AGPL-3.0-only
import { tableQueue } from './waitlist.js';

/**
 * The rake a player was quoted when they joined a full cash table's waiting list.
 * The seat offer opens the plain table link, so the wait keeps the quote: taking the held seat
 * is checked against it, as a seat request carrying the quote would be.
 *
 * Quotes live in the wait-list state, `quotes[queueKey][userId]`, and are saved in the same row
 * as the queues (waitlist-store.js). Joining the queue and keeping its quote are one write, and a
 * quote is kept only while its player still waits for that table: in its queue, or holding a seat
 * offered from it. A server that does not know quotes rewrites the row without them, so a quote
 * can never outlive a wait that such a server changed.
 */

const EMPTY = Object.freeze({});

/** A quote as a seat request carries it ({ percent, cap, from? }), or null when it cannot be read. */
export function readQuote(quote) {
  const percent = Number(quote?.percent), cap = Number(quote?.cap ?? 0);
  if (!Number.isFinite(percent) || !Number.isFinite(cap) || percent < 0 || cap < 0) return null;
  return Object.freeze(quote.from === 'table' ? { percent, cap, from: 'table' } : { percent, cap });
}

/**
 * Whether the player waits for this table: in its own queue, or holding a seat offered from it.
 * Given `now`, an offer counts only before its deadline, the rule `waitlist.accept` uses for the seat.
 */
export function waitsFor(state, tableId, userId, now = null) {
  const queueKey = tableQueue(tableId);
  return (state.queues[queueKey] || []).includes(userId)
    || state.offers.some((o) => o.tableId === tableId && o.userId === userId && o.queueKey === queueKey
      && (now === null || now < o.deadline));
}

/**
 * The quote the player is waiting with for this table, or null. An offer past its deadline no longer
 * carries its quote, even before the sweep drops it: the seat can no longer be taken from it either.
 */
export function quoteFor(state, tableId, userId, now = Date.now()) {
  if (!waitsFor(state, tableId, userId, now)) return null;
  return state.quotes?.[tableQueue(tableId)]?.[userId] ?? null;
}

const withQuotes = (state, quotes) => Object.freeze({ ...state, quotes: Object.freeze(quotes) });

/** The state with the player's quote for this table kept; an unreadable quote changes nothing. */
export function withQuote(state, tableId, userId, quote) {
  const read = readQuote(quote);
  if (!read) return state;
  const queueKey = tableQueue(tableId);
  const forQueue = Object.freeze({ ...(state.quotes?.[queueKey] || EMPTY), [userId]: read });
  return withQuotes(state, { ...(state.quotes || EMPTY), [queueKey]: forQueue });
}

/** The state keeping only the quotes of players still waiting for their table (the same state if none goes). */
export function keepWaitingQuotes(state) {
  const quotes = state.quotes || EMPTY;
  let dropped = false;
  const kept = {};
  for (const [queueKey, byUser] of Object.entries(quotes)) {
    const tableId = queueKey.slice(2);
    const stay = Object.entries(byUser).filter(([userId]) => queueKey.startsWith('t:') && waitsFor(state, tableId, Number(userId)));
    if (stay.length !== Object.keys(byUser).length) dropped = true;
    if (stay.length) kept[queueKey] = Object.freeze(Object.fromEntries(stay));
  }
  return dropped ? withQuotes(state, kept) : state;
}

/** Quotes read back from a saved row, kept only for players the restored state still has waiting. */
export function restoreQuotes(state, raw) {
  const quotes = {};
  for (const [queueKey, byUser] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    if (!queueKey.startsWith('t:') || !byUser || typeof byUser !== 'object') continue;
    const read = Object.entries(byUser).map(([userId, quote]) => [userId, readQuote(quote)]).filter(([, quote]) => quote);
    if (read.length) quotes[queueKey] = Object.freeze(Object.fromEntries(read));
  }
  return keepWaitingQuotes(withQuotes(state, quotes));
}
