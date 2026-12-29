// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Limits on value an administrator creates or promises: a large amount needs a recent password, and all
 * administrators together share one total per UTC day. Call `check` and `record` without waiting in
 * between, in the transaction that pays, so two requests cannot both use the last of the day's total.
 */
import { CONFIRM_REFUSAL } from './control-login.js';
import { UNITS } from './control-units.js';

export const CONFIRM_ABOVE_CHIPS = 1_000_000;
export const DAILY_CHIPS = 10_000_000;
export const DAILY_ENV = 'GGPOKER_ADMIN_DAILY_CHIPS'; // Changed on the server only, so not by the person it limits.

export function dailyLimitFrom(env) {
  const raw = env[DAILY_ENV];
  if (raw === undefined || raw === '') return DAILY_CHIPS;
  const chips = Number(raw);
  if (!Number.isSafeInteger(chips) || chips < 0 || chips > Number.MAX_SAFE_INTEGER / 100) throw new Error(`${DAILY_ENV} must be a whole number of chips`);
  return chips;
}

export function createIssueLimits({ db, dailyChips = DAILY_CHIPS, confirmAboveChips = CONFIRM_ABOVE_CHIPS, now = Date.now, allowance = () => null }) {
  db.exec(`CREATE TABLE IF NOT EXISTS admin_issued (
    id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL, currency TEXT NOT NULL,
    amount INTEGER NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_admin_issued_day ON admin_issued(currency, created_at);`);
  const total = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM admin_issued WHERE currency = ? AND created_at >= ?');
  const insert = db.prepare('INSERT INTO admin_issued (actor_id,currency,amount,source,created_at) VALUES (?,?,?,?,?)');
  const own = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM admin_issued WHERE currency = ? AND created_at >= ? AND actor_id = ?');
  const today = () => `${new Date(now()).toISOString().slice(0, 10)}T00:00:00.000Z`;
  const issuedToday = (currency) => Number(total.get(currency, today()).total);

  /** Null when these amounts may be moved, else `{ status, body }`. Taking away creates nothing, but a large amount needs the password too. */
  function check(actor, amounts, { confirmed }) {
    const created = amounts.filter(({ amount }) => amount > 0);
    if (!amounts.every(({ amount }) => Number.isSafeInteger(amount))) return { status: 400, body: { error: 'Enter whole amounts of a possible size.' } };
    for (const { currency, amount } of created) {
      if (issuedToday(currency) + amount > dailyChips * UNITS[currency]) {
        return { status: 409, body: { code: 'daily_limit', error: `This passes the daily limit of ${dailyChips.toLocaleString('en-US')} that administrators can create or promise together. It starts again at 00:00 UTC.` } };
      }
      const line = allowance(actor.id, currency); // Set while a second administrator is asked for (control-approvals.js).
      if (line !== null && Number(own.get(currency, today(), actor.id).total) + amount > line) {
        return { status: 409, body: { code: 'needs_approval', error: `Above ${(line / UNITS[currency]).toLocaleString('en-US')} a day you need a second administrator. Ask for it under Daily close.` } };
      }
    }
    const isLarge = amounts.some(({ currency, amount }) => Math.abs(amount) > confirmAboveChips * UNITS[currency]);
    return isLarge && !confirmed ? CONFIRM_REFUSAL : null;
  }

  function record(actor, amounts, source) {
    const at = new Date(now()).toISOString();
    for (const { currency, amount } of amounts) if (amount > 0) insert.run(actor.id, currency, amount, source, at);
  }

  /** For a change that is saved in one go: refuse, or save and count it together. */
  function promise({ actor, amounts, source, confirmed }, save) {
    const refusal = check(actor, amounts, { confirmed });
    if (refusal) return { refusal };
    const run = () => { const saved = save(); record(actor, amounts, source); return { saved }; };
    if (db.isTransaction) return run();
    db.exec('BEGIN IMMEDIATE');
    try { const result = run(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  return { check, record, promise, summary: () => ({ dailyChips, confirmAboveChips, issuedTodayChips: issuedToday('USD') / UNITS.USD }) };
}
