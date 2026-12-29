// SPDX-License-Identifier: AGPL-3.0-only
// A player's email address: confirmed by a mailed link, then usable to reset a forgotten password.
// An address nobody confirmed may be a typing mistake, so it never receives a reset link.
import { createHash, randomBytes } from 'node:crypto';

const MINUTE = 60_000;
const LIFETIME_MS = Object.freeze({ confirm: 24 * 60 * MINUTE, reset: 30 * MINUTE });
/** A reset link this new is still in the player's inbox: a stranger asking again must not replace it. */
const FRESH_MS = 5 * MINUTE;
const MAX_LENGTH = 120;
const ADDRESS = /^[^\s@<>"(),:;\\[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*[a-z0-9]$/i;

const hashOf = (token) => createHash('sha256').update(token).digest('hex');
const keyOf = (email) => email.toLowerCase();

/** The address as typed, or null when it cannot be one. */
export function emailFrom(value) {
  const email = typeof value === 'string' ? value.trim() : '';
  return email.length <= MAX_LENGTH && ADDRESS.test(email) ? email : null;
}

/** `isAvailable(user)`: the accounts that may recover by themselves. */
export function createAccountEmail({ db, isAvailable, now = Date.now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS confirmed_emails (user_id INTEGER PRIMARY KEY REFERENCES users(id), email TEXT NOT NULL, email_key TEXT NOT NULL UNIQUE, confirmed_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS email_links (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, email TEXT NOT NULL, expires_at TEXT NOT NULL, UNIQUE (user_id, kind));
    -- The database cancels links, whichever statement or build makes the change (as for recovery codes).
    CREATE TRIGGER IF NOT EXISTS email_links_cancelled AFTER UPDATE OF password,banned,is_admin,staff_role,deleted_at,email ON users
      WHEN NEW.password IS NOT OLD.password OR NEW.banned IS NOT OLD.banned OR NEW.is_admin IS NOT OLD.is_admin
        OR NEW.staff_role IS NOT OLD.staff_role OR NEW.deleted_at IS NOT OLD.deleted_at OR NEW.email IS NOT OLD.email
      BEGIN DELETE FROM email_links WHERE user_id=NEW.id; END;
    -- An address somebody else put on the account was not confirmed by its player.
    CREATE TRIGGER IF NOT EXISTS confirmed_email_replaced AFTER UPDATE OF email ON users WHEN NEW.email IS NOT OLD.email
      BEGIN DELETE FROM confirmed_emails WHERE user_id=NEW.id; END;`);
  const userById = db.prepare('SELECT * FROM users WHERE id=? AND deleted_at IS NULL');
  const confirmedFor = db.prepare('SELECT email FROM confirmed_emails WHERE user_id=?');

  /** Make a link's secret, replacing the earlier one of its kind. Only its hash is kept. */
  function issue(userId, kind, email) {
    const token = randomBytes(32).toString('base64url');
    db.prepare(`INSERT INTO email_links (token_hash,user_id,kind,email,expires_at) VALUES (?,?,?,?,?)
      ON CONFLICT(user_id,kind) DO UPDATE SET token_hash=excluded.token_hash,email=excluded.email,expires_at=excluded.expires_at`)
      .run(hashOf(token), userId, kind, email, new Date(now() + LIFETIME_MS[kind]).toISOString());
    return token;
  }
  /** The account and address a working link is for, or null. */
  function find(token, kind) {
    if (typeof token !== 'string') return null;
    const link = db.prepare('SELECT * FROM email_links WHERE token_hash=? AND kind=?').get(hashOf(token), kind);
    const user = link && Date.parse(link.expires_at) > now() && userById.get(link.user_id);
    return user && !user.banned && isAvailable(user) ? { user, email: link.email } : null;
  }
  function status(user) {
    const row = confirmedFor.get(user.id);
    return { available: isAvailable(user), email: row?.email ?? user.email ?? '', confirmed: !!row };
  }
  /** Where a reset link for this name may go: an account with a confirmed address, or null. */
  function resetTarget(name) {
    if (typeof name !== 'string') return null;
    const key = name.trim().toLowerCase();
    // The same names as signing in, and the confirmed address.
    const user = db.prepare('SELECT * FROM users WHERE lower(login)=? AND deleted_at IS NULL').get(key)
      || db.prepare('SELECT * FROM users WHERE lower(nick)=? AND deleted_at IS NULL').get(key)
      || db.prepare('SELECT u.* FROM confirmed_emails c JOIN users u ON u.id=c.user_id WHERE c.email_key=? AND u.deleted_at IS NULL').get(key);
    const email = user && !user.banned && isAvailable(user) && confirmedFor.get(user.id)?.email;
    return email ? { user, email } : null;
  }
  /** Use a confirmation link. Returns `{ user, email, before }`, `{ taken: true }`, or null when the link does not work. */
  function confirm(token) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const found = find(token, 'confirm');
      const taken = !!found && !!db.prepare('SELECT 1 FROM confirmed_emails WHERE email_key=? AND user_id!=?').get(keyOf(found.email), found.user.id);
      const before = found ? confirmedFor.get(found.user.id)?.email ?? null : null;
      if (found && !taken) {
        db.prepare('UPDATE users SET email=? WHERE id=?').run(found.email, found.user.id);
        db.prepare('DELETE FROM email_links WHERE user_id=?').run(found.user.id);
        db.prepare('INSERT INTO confirmed_emails VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,email_key=excluded.email_key,confirmed_at=excluded.confirmed_at')
          .run(found.user.id, found.email, keyOf(found.email), new Date(now()).toISOString());
      }
      db.exec('COMMIT');
      if (!found) return null;
      return taken ? { taken: true } : { user: found.user, email: found.email, before };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function hasFreshReset(userId) {
    const link = db.prepare("SELECT expires_at FROM email_links WHERE user_id=? AND kind='reset'").get(userId);
    return !!link && Date.parse(link.expires_at) - now() > LIFETIME_MS.reset - FRESH_MS;
  }
  /** Drop a link whose message never left. */
  const withdraw = (token) => db.prepare('DELETE FROM email_links WHERE token_hash=?').run(hashOf(token));
  /** Drop the links and the confirmed address: whoever is being shut out may have confirmed their own. */
  function forget(userId) {
    db.prepare('DELETE FROM email_links WHERE user_id=?').run(userId);
    db.prepare('DELETE FROM confirmed_emails WHERE user_id=?').run(userId);
  }
  return { status, issue, find, resetTarget, hasFreshReset, confirm, withdraw, forget };
}
