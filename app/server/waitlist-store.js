/**
 * Durable wait list (REA F07). The pure model in waitlist.js lives in memory; this module
 * writes it to one SQLite row on every change and reads it back on boot, so queued players
 * keep their place across a restart.
 *
 * Seat offers are not restored as offers: a restart cashes every seat out and closes the
 * live tables, so a held seat no longer exists. Each holder of an offer still open when the
 * list was last saved goes back to the head of the queue the offer came from and is offered a
 * seat again when the table next runs. An offer already past its deadline then had expired on
 * the live server, which drops its holder: it comes back expired, with no place and no quote.
 */
import * as waitlist from './waitlist.js';
import { restoreQuotes } from './waitlist-quotes.js';

const QUEUE_KEY = /^[tg]:.{1,200}$/;
const isUserId = (v) => Number.isSafeInteger(v) && v > 0;

export function ensureWaitlistTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS waitlist_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    state TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
}

/** What a player or admin is told when a change they asked for could not be saved. */
export const WAITLIST_NOT_SAVED = 'The waiting list could not be saved just now. Nothing changed: please try again.';

/** A wait-list change refused because it could not be saved: nothing changed, so it can be tried again. */
export class WaitlistNotSavedError extends Error {
  constructor(cause) {
    super('The waiting list could not be saved', { cause });
    this.name = 'WaitlistNotSavedError';
  }
}

export function saveWaitlist(db, state, now = Date.now()) {
  // Club rake quotes ride in the same row, so a queue entry and its quote are saved together.
  // savedAt dates the snapshot, so a restart can tell an offer that had already expired.
  const json = JSON.stringify({ queues: state.queues, offers: state.offers, quotes: state.quotes || {}, savedAt: now });
  db.prepare(`INSERT INTO waitlist_state (id, state, updated_at) VALUES (1, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`).run(json);
}

/** Validate a stored snapshot into a fresh, frozen wait-list state (offers become queue heads). */
export function restoreWaitlist(raw) {
  const queues = {};
  const add = (key, ids, atHead = false) => {
    if (!QUEUE_KEY.test(key) || !Array.isArray(ids)) return;
    const current = queues[key] || [];
    const merged = atHead ? [...ids, ...current] : [...current, ...ids];
    queues[key] = [...new Set(merged.filter(isUserId))];
  };
  for (const [key, ids] of Object.entries(raw?.queues || {})) add(key, ids);
  const savedAt = Number(raw?.savedAt);
  const expiredBySave = (o) => Number.isFinite(savedAt) && Number(o?.deadline) <= savedAt;
  const offers = (Array.isArray(raw?.offers) ? raw.offers : []).filter((o) => !expiredBySave(o));
  for (const o of [...offers].reverse()) add(String(o?.queueKey || ''), [o?.userId], true);
  const frozen = Object.fromEntries(
    Object.entries(queues).filter(([, ids]) => ids.length).map(([key, ids]) => [key, Object.freeze(ids)]),
  );
  return restoreQuotes(Object.freeze({ ...waitlist.createWaitlist(), queues: Object.freeze(frozen) }), raw?.quotes);
}

/** The saved wait list, or an empty one when nothing (or nothing valid) is stored. */
export function loadWaitlist(db) {
  try {
    const row = db.prepare('SELECT state FROM waitlist_state WHERE id = 1').get();
    return row?.state ? restoreWaitlist(JSON.parse(row.state)) : waitlist.createWaitlist();
  } catch {
    return waitlist.createWaitlist();
  }
}
