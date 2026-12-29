// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A second administrator for large amounts.
 *
 *   GET  /api/admin/approvals                      whether it is on, and what is waiting
 *   POST /api/admin/approvals                      ask: { currency, amount, reason }, in chips, tickets or gems
 *   POST /api/admin/approvals/setting              { on }
 *   POST /api/admin/approvals/<id>/approve|refuse
 *
 * While it is on, one administrator can create or promise up to the large-amount line per UTC day. An
 * approval raises that person's own line for that day, so every way of creating value obeys it without
 * knowing about it. The shared daily total of control-issue.js still holds.
 */
import { UNITS } from './control-units.js';

const ROUTE = /^\/api\/admin\/approvals(?:\/(setting)|\/([1-9]\d{0,14})\/(approve|refuse))?$/;
const REASON = Object.freeze({ min: 3, max: 200 });
/** Switching it off waits a day, so a stolen session cannot do both at once. */
export const OFF_DELAY_MS = 86_400_000;
/** Someone who just became an administrator, or whose password was just reset by one, cannot approve yet. */
const NEW_APPROVER_MS = 86_400_000;
const SETTING = 'second_approval';
const MAX_LISTED = 50;
/** What can be created: promised play chips are counted as the Play Money they become. */
const ASKABLE = Object.freeze(['USD', 'TICKET', 'GEM']);

const refuse = (status, error) => { throw Object.assign(new Error(error), { refusal: { status, body: { error } } }); };

export function createApprovals({ db, json, readBody, requireAdmin, getSetting, setSetting, limits, now = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS approval_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id INTEGER NOT NULL, currency TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0),
      reason TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','refused')),
      decided_by INTEGER, decided_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_approval_requests_actor ON approval_requests(actor_id, status, decided_at);`);
  const at = () => new Date(now()).toISOString();
  const today = () => `${at().slice(0, 10)}T00:00:00.000Z`;
  const audit = (actor, action, detail) => db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)').run(actor.login, action, JSON.stringify(detail));
  const granted = db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM approval_requests WHERE status = 'approved' AND actor_id = ? AND currency = ? AND decided_at >= ?");
  const admins = () => db.prepare('SELECT id, login, nick FROM users WHERE is_admin = 1 AND banned = 0 AND deleted_at IS NULL').all();

  function state() {
    const { on = false, offAt = null } = getSetting(SETTING, null) ?? {};
    const isOn = Boolean(on) && !(offAt && Date.parse(offAt) <= now());
    return { on: isOn, offAt: isOn ? offAt : null };
  }
  /** What this person may create today in the wallet's smallest unit, or null when no second person is asked for. */
  const allowance = (actorId, currency) => (state().on ? limits.confirmAboveChips * UNITS[currency] + Number(granted.get(actorId, currency, today()).total) : null);

  function setOn(actor, on) {
    if (typeof on !== 'boolean') refuse(400, 'Choose on or off.');
    const before = state();
    if (on && admins().length < 2) refuse(409, 'This needs a second administrator with an own account.');
    const next = on ? { on: true, offAt: null } : before.on ? { on: true, offAt: before.offAt ?? new Date(now() + OFF_DELAY_MS).toISOString() } : { on: false, offAt: null };
    if (next.on === before.on && next.offAt === before.offAt) return;
    setSetting(SETTING, next);
    audit(actor, 'second_approval', { changes: { on: { from: before.on, to: next.on }, off_at: { from: before.offAt, to: next.offAt } } });
  }

  function ask(actor, { currency, amount, reason }) {
    if (!state().on) refuse(409, 'No approval is needed: it is switched off.');
    if (!ASKABLE.includes(currency)) refuse(400, 'Unknown currency.');
    const units = Number(amount) * UNITS[currency];
    if (!Number.isSafeInteger(Number(amount)) || amount <= 0 || amount > limits.dailyChips) refuse(400, `Enter a whole amount up to ${limits.dailyChips.toLocaleString('en-US')}.`);
    const text = typeof reason === 'string' ? reason.trim() : '';
    if (text.length < REASON.min || text.length > REASON.max) refuse(400, `Give a reason of ${REASON.min}-${REASON.max} characters`);
    if (db.prepare("SELECT 1 FROM approval_requests WHERE actor_id = ? AND currency = ? AND status = 'open' AND created_at >= ?").get(actor.id, currency, today())) refuse(409, 'Your earlier request is still waiting.');
    const { lastInsertRowid } = db.prepare('INSERT INTO approval_requests (actor_id, currency, amount, reason, created_at) VALUES (?,?,?,?,?)').run(actor.id, currency, units, text, at());
    audit(actor, 'ask_approval', { request: Number(lastInsertRowid), currency, amount: Number(amount), reason: text });
  }

  function isNewApprover(actor) {
    const since = new Date(now() - NEW_APPROVER_MS).toISOString().replace('T', ' ').slice(0, 19);
    return Boolean(db.prepare(`SELECT 1 FROM audit_log WHERE action IN ('grant_admin','resetpw') AND actor <> ? AND created_at >= ?
      AND (detail = ? OR detail LIKE ? OR detail LIKE ?)`).get(actor.login, since, `user ${actor.id}`, `user ${actor.id} %`, `user ${actor.id}:%`));
  }

  function decide(actor, id, isApproved) {
    const request = db.prepare('SELECT r.*, u.login FROM approval_requests r JOIN users u ON u.id = r.actor_id WHERE r.id = ?').get(id);
    if (!request) refuse(404, 'not found');
    if (request.status !== 'open') refuse(409, 'This request was already answered.');
    if (request.created_at < today()) refuse(409, 'This request was for an earlier day.');
    if (isApproved && request.actor_id === actor.id) refuse(403, 'Another administrator must approve this.');
    if (isApproved && isNewApprover(actor)) refuse(403, 'You can approve a day after you became an administrator or your password was reset.');
    db.prepare('UPDATE approval_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').run(isApproved ? 'approved' : 'refused', actor.id, at(), id);
    audit(actor, isApproved ? 'approve_amount' : 'refuse_amount', { request: id, asked_by: request.login, currency: request.currency, amount: request.amount / UNITS[request.currency], reason: request.reason });
  }

  function list(actor) {
    const rows = db.prepare(`SELECT r.*, a.login AS asked_by, d.login AS answered_by FROM approval_requests r JOIN users a ON a.id = r.actor_id
      LEFT JOIN users d ON d.id = r.decided_by ORDER BY r.id DESC LIMIT ${MAX_LISTED}`).all();
    return { ...state(), administrators: admins().length, aboveChips: limits.confirmAboveChips, dailyChips: limits.dailyChips,
      requests: rows.map(({ actor_id, decided_by, ...row }) => ({ ...row, amount: row.amount / UNITS[row.currency], is_mine: actor_id === actor.id, status: row.status === 'open' && row.created_at < today() ? 'expired' : row.status })) };
  }

  async function handle(req, res, url) {
    const match = ROUTE.exec(url.pathname);
    if (!match) return false;
    if (!requireAdmin(req, res)) return true;
    const [, isSetting, id, answer] = match;
    if (req.method !== 'POST' && (req.method !== 'GET' || isSetting || id)) { json(res, 405, { error: 'method not allowed' }); return true; }
    const body = req.method === 'POST' ? (await readBody(req)) ?? {} : null;
    const actor = requireAdmin(req, res); // The role may have been taken away while the body arrived.
    if (!actor) return true;
    try {
      if (isSetting) setOn(actor, body.on);
      else if (id) decide(actor, Number(id), answer === 'approve');
      else if (body) ask(actor, body);
      json(res, 200, body ? { ok: true } : list(actor));
    } catch (error) {
      if (!error.refusal) throw error;
      json(res, error.refusal.status, error.refusal.body);
    }
    return true;
  }
  return { handle, allowance };
}
