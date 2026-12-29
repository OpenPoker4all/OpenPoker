// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Warnings and bans: why, for how long, who decided, and the player's one appeal.
 *
 *   GET  /api/admin/users/<id>/sanctions
 *   POST /api/admin/sanctions/<id>/appeal      { accept, answer }
 *   POST /api/auth/appeal                      { ticket, text }, from the sign-in page
 *
 * users.banned stays the one switch every other part of the site reads. A row here says why it is on and
 * when it goes off again. A trigger closes the row whenever that switch goes off, whichever code did it.
 */
import { STAFF_REFUSED, mayModerate } from './admin-staff.js';
import { randomUUID } from 'node:crypto';

const ROUTE = /^\/api\/admin\/(?:users\/([1-9]\d{0,14})\/sanctions|sanctions\/([1-9]\d{0,14})\/appeal)$/;
const APPEAL_ROUTE = '/api/auth/appeal';
const DAY_MS = 86_400_000;
const MAX_DAYS = 3650;
const TICKET_MS = 30 * 60_000;
const MAX_TICKETS = 1000;
const APPEAL_BODY_MAX_BYTES = 16 * 1024;
const MESSAGE = Object.freeze({ min: 3, max: 400 });
const APPEAL = Object.freeze({ min: 10, max: 1000 });
const MAX_LISTED = 100;

const refuse = (status, error) => { throw Object.assign(new Error(error), { refusal: { status, body: { error } } }); };
const textIn = (value, { min, max }) => { const text = typeof value === 'string' ? value.trim() : ''; return text.length >= min && text.length <= max ? text : null; };

export function ensureSanctions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS sanctions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('warning','ban')),
      reason TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', case_id INTEGER, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
      ends_at TEXT, lifted_at TEXT, lifted_by TEXT,
      appeal TEXT, appeal_at TEXT, appeal_status TEXT CHECK (appeal_status IN ('open','accepted','refused','ended')), appeal_answer TEXT, appeal_by TEXT, appeal_answered_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_sanctions_user ON sanctions(user_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sanctions_one_ban ON sanctions(user_id) WHERE kind = 'ban' AND lifted_at IS NULL;
    CREATE TRIGGER IF NOT EXISTS sanctions_unbanned AFTER UPDATE OF banned ON users WHEN OLD.banned <> 0 AND NEW.banned = 0
    BEGIN UPDATE sanctions SET lifted_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = NEW.id AND kind = 'ban' AND lifted_at IS NULL; END;
    -- Nobody is left to answer once the ban or the account has ended.
    CREATE TRIGGER IF NOT EXISTS sanctions_appeal_ended AFTER UPDATE OF lifted_at ON sanctions WHEN NEW.lifted_at IS NOT NULL AND NEW.appeal_status = 'open'
    BEGIN UPDATE sanctions SET appeal_status = 'ended' WHERE id = NEW.id; END;
    CREATE TRIGGER IF NOT EXISTS sanctions_deleted AFTER UPDATE OF deleted_at ON users WHEN NEW.deleted_at IS NOT NULL
    BEGIN UPDATE sanctions SET appeal_status = 'ended' WHERE user_id = NEW.id AND appeal_status = 'open'; END;`);
}

/**
 * `lock(userId)` ends the player's sessions and seats. `send(actor, userId, text)` puts a message in
 * their Messages. Both exist in index.js already.
 */
export function createSanctions({ db, json, readBody, requireAdmin, lock, send, mayUseCase = () => true, now = Date.now }) {
  ensureSanctions(db);
  const at = () => new Date(now()).toISOString();
  const audit = (actor, action, detail) => db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)').run(actor, action, detail);
  const running = db.prepare("SELECT * FROM sanctions WHERE user_id = ? AND kind = 'ban' AND lifted_at IS NULL");
  const insert = db.prepare('INSERT INTO sanctions (user_id, kind, reason, message, case_id, created_by, created_at, ends_at) VALUES (?,?,?,?,?,?,?,?)');
  let tickets = new Map(); // ticket -> { userId, until }: who proved the password of a locked account.

  function inTransaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  /** What an administrator typed for the player and for how long. Throws a refusal. */
  function parsed(actor, { message, days, caseId }, isWarning) {
    const said = message === undefined || message === '' ? '' : textIn(message, MESSAGE);
    if (said === null || (isWarning && !said)) refuse(400, `Write a message to the player of ${MESSAGE.min}-${MESSAGE.max} characters`);
    if (days !== undefined && days !== null && !(Number.isSafeInteger(days) && days >= 1 && days <= MAX_DAYS)) refuse(400, `Choose 1 to ${MAX_DAYS} days, or no end.`);
    const inCase = caseId ?? null;
    if (inCase !== null && !db.prepare('SELECT 1 FROM fair_cases WHERE id = ?').get(Number(inCase))) refuse(404, 'This case does not exist.');
    if (inCase !== null && !mayUseCase(actor, Number(inCase))) refuse(403, 'This case concerns you or a colleague. Ask an administrator.');
    return { said, endsAt: days ? new Date(now() + days * DAY_MS).toISOString() : null, inCase };
  }

  function ban(actor, target, reason, body) {
    if (target.id === actor.id) refuse(400, 'You cannot ban yourself');
    if (target.deleted_at) refuse(409, 'This account was deleted.');
    const { said, endsAt, inCase } = parsed(actor, body, false);
    inTransaction(() => {
      // A new decision replaces the running one, so it is never unclear which end counts. An appeal still waiting moves along.
      const before = running.get(target.id);
      db.prepare("UPDATE sanctions SET lifted_at = ?, lifted_by = ? WHERE user_id = ? AND kind = 'ban' AND lifted_at IS NULL").run(at(), actor.login, target.id);
      db.prepare('UPDATE users SET banned = 1 WHERE id = ?').run(target.id);
      const { lastInsertRowid } = insert.run(target.id, 'ban', reason, said, inCase, actor.login, at(), endsAt);
      if (before?.appeal_status === 'open') {
        db.prepare("UPDATE sanctions SET appeal = ?, appeal_at = ?, appeal_status = 'open' WHERE id = ?").run(before.appeal, before.appeal_at, lastInsertRowid);
        db.prepare('UPDATE sanctions SET appeal = NULL, appeal_at = NULL, appeal_status = NULL WHERE id = ?').run(before.id);
      }
      audit(actor.login, 'ban', `user ${target.id}${target.banned ? ' (already so)' : ' (changed)'}: ${reason}${endsAt ? ` · until ${endsAt}` : ''}`);
    });
    lock(target.id);
  }

  function lift(login, userId) {
    db.prepare("UPDATE sanctions SET lifted_at = ?, lifted_by = ? WHERE user_id = ? AND kind = 'ban' AND lifted_at IS NULL").run(at(), login, userId);
    db.prepare('UPDATE users SET banned = 0 WHERE id = ? AND deleted_at IS NULL').run(userId);
  }
  function unban(actor, target, reason) {
    if (target.deleted_at) refuse(409, 'This account was deleted.');
    inTransaction(() => {
      lift(actor.login, target.id);
      audit(actor.login, 'unban', `user ${target.id}${target.banned ? ' (changed)' : ' (already so)'}: ${reason}`);
    });
  }

  function warn(actor, target, reason, body) {
    if (target.deleted_at) refuse(409, 'This account was deleted.');
    const { said, inCase } = parsed(actor, { ...body, days: undefined }, true);
    inTransaction(() => {
      insert.run(target.id, 'warning', reason, said, inCase, actor.login, at(), null);
      send(actor, target.id, said);
      audit(actor.login, 'warn', `user ${target.id}: ${reason}`);
    });
  }

  /** Ends every ban whose time is up. */
  function sweep() {
    for (const { user_id: userId, ends_at: endsAt } of db.prepare("SELECT user_id, ends_at FROM sanctions WHERE kind = 'ban' AND lifted_at IS NULL AND ends_at <= ?").all(at())) {
      inTransaction(() => { lift('system', userId); audit('system', 'unban', `user ${userId} (changed): the ban ended ${endsAt}`); });
    }
  }

  /** What the sign-in page may tell someone who typed the right password of a locked account. */
  function lockedAnswer(user) {
    const row = running.get(user.id);
    // One for each account, so nobody can push out the tickets of others by signing in again and again.
    tickets = new Map([...tickets].filter(([, { userId, until }]) => userId !== user.id && until > now()).slice(-MAX_TICKETS + 1));
    const canAppeal = !row?.appeal_status;
    const ticket = canAppeal ? randomUUID() : null;
    if (ticket) tickets.set(ticket, { userId: user.id, until: now() + TICKET_MS });
    return { error: 'This account is locked. Contact support.', code: 'account_locked',
      lock: { until: row?.ends_at ?? null, message: row?.message ?? '', appeal: row?.appeal_status ?? null, answer: row?.appeal_answer ?? '', ticket } };
  }

  function appeal({ ticket, text }) {
    const known = tickets.get(String(ticket ?? ''));
    if (!known || known.until <= now()) refuse(403, 'Sign in again to send your appeal.');
    const said = textIn(text, APPEAL);
    if (!said) refuse(400, `Write ${APPEAL.min}-${APPEAL.max} characters`);
    const { userId } = known;
    if (!db.prepare('SELECT 1 FROM users WHERE id = ? AND banned = 1 AND deleted_at IS NULL').get(userId)) refuse(409, 'This account is open again. Sign in.');
    inTransaction(() => {
      // Bans from before this list existed have no row yet.
      const id = running.get(userId)?.id ?? insert.run(userId, 'ban', 'Banned before reasons were kept here; see the history', '', null, 'system', at(), null).lastInsertRowid;
      const { changes } = db.prepare("UPDATE sanctions SET appeal = ?, appeal_at = ?, appeal_status = 'open' WHERE id = ? AND appeal_status IS NULL").run(said, at(), id);
      if (!changes) refuse(409, 'You have already sent an appeal.');
    });
    tickets.delete(ticket);
  }

  function answerAppeal(actor, id, { accept, answer }) {
    const row = db.prepare('SELECT * FROM sanctions WHERE id = ?').get(id) ?? refuse(404, 'not found');
    if (typeof accept !== 'boolean') refuse(400, 'Choose accept or refuse.');
    const said = textIn(answer, MESSAGE) ?? refuse(400, `Write an answer to the player of ${MESSAGE.min}-${MESSAGE.max} characters`);
    if (row.appeal_status !== 'open') refuse(409, 'This appeal was already answered.');
    inTransaction(() => {
      db.prepare('UPDATE sanctions SET appeal_status = ?, appeal_answer = ?, appeal_by = ?, appeal_answered_at = ? WHERE id = ?').run(accept ? 'accepted' : 'refused', said, actor.login, at(), id);
      audit(actor.login, accept ? 'accept_appeal' : 'refuse_appeal', JSON.stringify({ userId: row.user_id, sanction: id, answer: said }));
      if (!accept) return;
      lift(actor.login, row.user_id);
      audit(actor.login, 'unban', `user ${row.user_id} (changed): appeal accepted`);
      send(actor, row.user_id, said);
    });
  }

  const list = (where, ...values) => db.prepare(`SELECT s.*, u.nick, u.login FROM sanctions s JOIN users u ON u.id = s.user_id WHERE ${where} ORDER BY s.id DESC LIMIT ${MAX_LISTED}`).all(...values);
  const ofPlayer = (userId) => list('s.user_id = ?', userId);
  const ofCase = (caseId) => list('s.case_id = ?', caseId);
  const appeals = () => list("s.appeal_status = 'open'");

  async function answer(req, res, url) {
    if (url.pathname === APPEAL_ROUTE) {
      if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
      appeal((await readBody(req, APPEAL_BODY_MAX_BYTES)) ?? {});
      return json(res, 200, { ok: true });
    }
    const [, userId, sanctionId] = ROUTE.exec(url.pathname);
    const reader = requireAdmin(req, res);
    if (!reader) return undefined;
    if (req.method !== (userId ? 'GET' : 'POST')) return json(res, 405, { error: 'method not allowed' });
    if (userId && !mayModerate(reader, db.prepare('SELECT id, is_admin, staff_role FROM users WHERE id = ?').get(Number(userId)) ?? { id: Number(userId) })) return json(res, 403, { error: STAFF_REFUSED });
    if (userId) return json(res, 200, { sanctions: ofPlayer(Number(userId)), banned: Boolean(db.prepare('SELECT banned FROM users WHERE id = ?').get(Number(userId))?.banned) });
    const body = (await readBody(req)) ?? {};
    const actor = requireAdmin(req, res); // The role may have been taken away while the body arrived.
    if (!actor) return undefined;
    answerAppeal(actor, Number(sanctionId), body);
    return json(res, 200, { ok: true });
  }
  /** Runs `work` and turns a refusal into its answer. */
  async function answered(res, work) {
    try { await work(); } catch (error) { if (!error.refusal) throw error; json(res, error.refusal.status, error.refusal.body); }
  }
  async function handle(req, res, url) {
    if (url.pathname !== APPEAL_ROUTE && !ROUTE.test(url.pathname)) return false;
    await answered(res, () => answer(req, res, url));
    return true;
  }
  /** The ban, unban and warn actions of POST /api/admin/users/<id>. */
  const act = (res, actor, target, reason, body) => answered(res, () => {
    ({ ban, unban, warn })[body.action](actor, target, reason, body);
    json(res, 200, { ok: true });
  });
  return { handle, act, sweep, lockedAnswer, appeals, ofCase };
}
