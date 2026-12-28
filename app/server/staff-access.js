// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How long staff keep their access, and when someone last checked that they still need it.
 *
 *   GET  /api/admin/staff               everyone with a staff role
 *   POST /api/admin/staff/<id>/review   this person still needs it
 *
 * The role itself stays in users.staff_role. A role without a row here was given by an older version:
 * it has no end and waits for its first review.
 */
import { db } from './db.js';

const DAY_MS = 86_400_000;
export const MAX_STAFF_DAYS = 365;
export const REVIEW_EVERY_DAYS = 31;
const ROUTE = /^\/api\/admin\/staff(?:\/([1-9]\d{0,14})\/review)?$/;

db.exec(`CREATE TABLE IF NOT EXISTS staff_access (
  user_id INTEGER PRIMARY KEY, given_by TEXT NOT NULL, given_at TEXT NOT NULL, until TEXT, reviewed_by TEXT NOT NULL, reviewed_at TEXT NOT NULL)`);

export const isStaffTerm = (days) => Number.isSafeInteger(days) && days >= 1 && days <= MAX_STAFF_DAYS;

/** Notes who gave the access and when it ends. Call it inside the transaction that sets the role. */
export function saveStaffAccess(actor, userId, days, now = Date.now()) {
  const at = new Date(now).toISOString(), until = days ? new Date(now + days * DAY_MS).toISOString() : null;
  const before = db.prepare('SELECT until FROM staff_access WHERE user_id = ?').get(userId);
  db.prepare(`INSERT INTO staff_access (user_id, given_by, given_at, until, reviewed_by, reviewed_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET given_by = excluded.given_by, given_at = excluded.given_at, until = excluded.until, reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at`)
    .run(userId, actor.login, at, until, actor.login, at);
  return { until, isChanged: (before?.until ?? null) !== until };
}

/** Ends every staff role whose time is up. */
export function endStaffAccess(now = Date.now()) {
  const due = db.prepare('SELECT u.id, u.login, u.staff_role, s.until FROM staff_access s JOIN users u ON u.id = s.user_id WHERE u.staff_role IS NOT NULL AND s.until <= ?').all(new Date(now).toISOString());
  if (!due.length) return 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { id, login, staff_role: role, until } of due) {
      db.prepare('UPDATE users SET staff_role = NULL WHERE id = ?').run(id);
      db.prepare("INSERT INTO audit_log (actor, action, detail) VALUES ('system', 'staff_ended', ?)").run(`user ${id} (${login}): ${role} ended ${until}`);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return due.length;
}

const reviewLimit = (now) => new Date(now - REVIEW_EVERY_DAYS * DAY_MS).toISOString();
/** How many people nobody has checked for a month. */
export const staffReviewsDue = (now = Date.now()) => Number(db.prepare(`SELECT COUNT(*) AS n FROM users u LEFT JOIN staff_access s ON s.user_id = u.id
  WHERE u.staff_role IS NOT NULL AND u.deleted_at IS NULL AND (s.reviewed_at IS NULL OR s.reviewed_at < ?)`).get(reviewLimit(now)).n);

function listStaff(now) {
  return db.prepare(`SELECT u.id, u.login, u.nick, u.staff_role AS role, u.banned, s.given_by, s.given_at, s.until, s.reviewed_by, s.reviewed_at,
      (SELECT MAX(a.created_at) FROM audit_log a WHERE a.actor = u.login) AS last_action
    FROM users u LEFT JOIN staff_access s ON s.user_id = u.id WHERE u.staff_role IS NOT NULL AND u.deleted_at IS NULL ORDER BY u.nick COLLATE NOCASE, u.id`)
    .all().map((row) => ({ ...row, banned: Boolean(row.banned), isReviewDue: !row.reviewed_at || row.reviewed_at < reviewLimit(now) }));
}

export function createStaffAccessRoute({ json, requireAdmin, now = Date.now }) {
  return function handle(req, res, url) {
    const match = ROUTE.exec(url.pathname);
    if (!match) return false;
    const actor = requireAdmin(req, res);
    if (!actor) return true;
    const id = match[1] && Number(match[1]);
    if (req.method !== (id ? 'POST' : 'GET')) { json(res, 405, { error: 'method not allowed' }); return true; }
    if (!id) { json(res, 200, { staff: listStaff(now()), reviewEveryDays: REVIEW_EVERY_DAYS }); return true; }
    const person = db.prepare('SELECT id, login, staff_role FROM users WHERE id = ? AND staff_role IS NOT NULL AND deleted_at IS NULL').get(id);
    if (!person) { json(res, 404, { error: 'This person has no staff role.' }); return true; }
    const at = new Date(now()).toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`INSERT INTO staff_access (user_id, given_by, given_at, until, reviewed_by, reviewed_at) VALUES (?,'',?,NULL,?,?)
        ON CONFLICT(user_id) DO UPDATE SET reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at`).run(id, at, actor.login, at);
      db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)').run(actor.login, 'review_staff', `user ${id} (${person.login}): ${person.staff_role} still needed`);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    json(res, 200, { ok: true });
    return true;
  };
}
