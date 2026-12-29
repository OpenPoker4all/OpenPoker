// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The daily close: every UTC day, what the wallets held + what was recorded must equal what they hold.
 *
 *   GET  /api/admin/closes?before=        the days, newest first
 *   GET  /api/admin/closes/now            the same comparison for the day so far; nothing is stored
 *   GET  /api/admin/closes/<id>           one day in full
 *   POST /api/admin/closes/<id>/explain   { note }: why a day did not balance
 *
 * A close never changes a wallet. A difference is carried into the next opening, so each one is reported
 * on the day it appeared and once only. Someone who finds the cause corrects it with a normal credit.
 */
import { MAX_GAPS, readClose } from './daily-close-read.js';
import { readAside } from './database-files.js';

export const CLOSE_CHECK_MS = 60_000;
const ROUTE = /^\/api\/admin\/closes(?:\/(now|[1-9]\d{0,14})(\/explain)?)?$/;
const PAGE_ROWS = 31;
const NOTE = Object.freeze({ min: 3, max: 500 });
const DAY_MS = 86_400_000;

const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const summaryOf = ({ report, ...row }) => { const { totals, gapCount, newBookGaps } = JSON.parse(report); return { ...row, totals, gapCount, newBookGaps }; };
const gapKey = (book, gap) => `${book}\n${gap.owner}\n${gap.account}\n${gap.held - gap.recorded}`;

export function ensureDailyClose(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS daily_closes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL UNIQUE, from_at TEXT, closed_at TEXT NOT NULL, to_tx INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('start','balanced','difference')), report TEXT NOT NULL,
      note TEXT, note_by TEXT, note_at TEXT);
    CREATE TABLE IF NOT EXISTS close_wallets (user_id INTEGER PRIMARY KEY, balance INTEGER NOT NULL, tickets INTEGER NOT NULL, gems INTEGER NOT NULL);`);
}

/** Whether this person's own money is among the differences: as the club's owner or as the player who holds it. */
const isAbout = ({ gaps, books }, userId) => gaps.some((gap) => gap.userId === userId)
  || books.some((book) => book.gaps.some((gap) => gap.owner === userId || [`wallet:${userId}`, String(userId)].includes(gap.account)));

export function createDailyClose({ db, json, readBody, requireAdmin, now = Date.now }) {
  ensureDailyClose(db);
  const newest = db.prepare('SELECT * FROM daily_closes ORDER BY id DESC LIMIT 1');
  const audit = (actor, action, detail) => db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)').run(actor, action, JSON.stringify(detail));
  let running = null;

  async function compared() {
    const { previous, changed, ...report } = await readAside(db, 'close', {}, readClose);
    const known = new Set((previous ? JSON.parse(previous.report).books : []).flatMap(({ book, gaps }) => gaps.map((gap) => gapKey(book, gap))));
    // An organizer's book is checked from its first entry, so an old difference shows every day: only a new one counts.
    const newBookGaps = previous ? report.books.reduce((sum, { book, gaps }) => sum + gaps.filter((gap) => !known.has(gapKey(book, gap))).length, 0) : 0;
    const status = !previous ? 'start' : report.gapCount || newBookGaps ? 'difference' : 'balanced';
    return { previous, changed, status, report: { ...report, newBookGaps } };
  }

  function store({ previous, changed, status, report }, day) {
    const at = new Date(now()).toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      const { lastInsertRowid } = db.prepare('INSERT INTO daily_closes (day, from_at, closed_at, to_tx, status, report) VALUES (?,?,?,?,?,?)')
        .run(day, previous?.closed_at ?? null, at, report.toTx, status, JSON.stringify(report));
      const save = db.prepare(`INSERT INTO close_wallets (user_id, balance, tickets, gems) VALUES (?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance, tickets = excluded.tickets, gems = excluded.gems`);
      for (const wallet of changed) save.run(...wallet);
      if (status === 'difference') audit('system', 'close_difference', { id: Number(lastInsertRowid), day, players: report.gapCount, books: report.newBookGaps });
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  /** Closes the day that ended, once. After a pause, one close covers all the days since the last. */
  async function closeWhenDue() {
    const day = dayOf(now() - DAY_MS);
    if (running || (newest.get()?.day ?? '') >= day) return false;
    running = compared().then((result) => store(result, day));
    try { await running; return true; } finally { running = null; }
  }

  const find = (id) => db.prepare('SELECT * FROM daily_closes WHERE id = ?').get(id);
  /** Every gap is kept, so the next day knows which are new; an answer shows the first ones. */
  const shown = (report) => ({ ...report, books: report.books.map((book) => ({ ...book, gaps: book.gaps.slice(0, MAX_GAPS) })) });
  const inFull = ({ report, ...row }) => ({ ...shown(JSON.parse(report)), ...row });

  async function explain(req, res, id) {
    const { note } = (await readBody(req)) ?? {};
    const actor = requireAdmin(req, res); // The role may have been taken away while the body arrived.
    if (!actor) return undefined;
    const text = typeof note === 'string' ? note.trim() : '';
    if (text.length < NOTE.min || text.length > NOTE.max) return json(res, 400, { error: `Give a reason of ${NOTE.min}-${NOTE.max} characters` });
    const close = find(id);
    if (!close) return json(res, 404, { error: 'not found' });
    const report = JSON.parse(close.report);
    if (!actor.is_admin && report.gapCount > report.gaps.length) return json(res, 403, { error: 'This day has more differences than are listed, so an administrator must explain it.' });
    if (!actor.is_admin && isAbout(report, actor.id)) return json(res, 403, { error: 'This difference is in your own wallet, so someone else must explain it.' });
    if (close.status !== 'difference') return json(res, 409, { error: 'This day has nothing to explain.' });
    db.prepare('UPDATE daily_closes SET note = ?, note_by = ?, note_at = ? WHERE id = ?').run(text, actor.login, new Date(now()).toISOString(), id);
    audit(actor.login, 'explain_close', { id, day: close.day, note: text, ...(close.note ? { before: close.note } : {}) });
    return json(res, 200, { ok: true });
  }

  async function answer(req, res, url, [, which, isExplain]) {
    if (!requireAdmin(req, res)) return undefined;
    if (isExplain) return req.method === 'POST' && which !== 'now' ? explain(req, res, Number(which)) : json(res, 405, { error: 'method not allowed' });
    if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' });
    if (which === 'now') {
      const { previous, status, report } = await compared();
      return json(res, 200, { close: { id: null, day: dayOf(now()), from_at: previous?.closed_at ?? null, closed_at: new Date(now()).toISOString(), status, note: null, ...shown(report) } });
    }
    if (which) { const close = find(Number(which)); return close ? json(res, 200, { close: inFull(close) }) : json(res, 404, { error: 'not found' }); }
    const before = Number(url.searchParams.get('before')) || Number.MAX_SAFE_INTEGER;
    const rows = db.prepare('SELECT * FROM daily_closes WHERE id < ? ORDER BY id DESC LIMIT ?').all(before, PAGE_ROWS + 1);
    return json(res, 200, { closes: rows.slice(0, PAGE_ROWS).map(summaryOf), hasMore: rows.length > PAGE_ROWS });
  }

  async function handle(req, res, url) {
    const match = ROUTE.exec(url.pathname);
    if (!match) return false;
    await answer(req, res, url, match);
    return true;
  }
  return { handle, closeWhenDue };
}
