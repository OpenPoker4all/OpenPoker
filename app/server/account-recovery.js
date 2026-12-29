// SPDX-License-Identifier: AGPL-3.0-only
// A player's own way back into an account without email: a code they made earlier and kept somewhere safe.
// It is random enough that a plain hash protects it, and it works once.
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

// Without 0/O and 1/I, which are easy to confuse on paper.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GROUPS = 4, GROUP_LENGTH = 5;
const MIN_PASSWORD_LENGTH = 6;
const WRONG = 'That account ID and recovery code do not match.';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const normalized = (code) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashCode = (code) => createHash('sha256').update(normalized(code)).digest('hex');
const newCode = () => Array.from({ length: GROUPS }, () => Array.from({ length: GROUP_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')).join('-');
const sameHash = (a, b) => timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

export function createAccountRecovery({ db, isGuest, now = Date.now }) {
  db.exec('CREATE TABLE IF NOT EXISTS account_recovery_codes (user_id INTEGER PRIMARY KEY REFERENCES users(id), code_hash TEXT NOT NULL, created_at TEXT NOT NULL)');
  // The database cancels the code, whichever statement or build makes the change: a code made before a new
  // password, a lock or a change of role must not open the account afterwards.
  db.exec(`CREATE TRIGGER IF NOT EXISTS account_recovery_cancelled AFTER UPDATE OF password,banned,is_admin,staff_role,deleted_at ON users
    WHEN NEW.password IS NOT OLD.password OR NEW.banned IS NOT OLD.banned OR NEW.is_admin IS NOT OLD.is_admin
      OR NEW.staff_role IS NOT OLD.staff_role OR NEW.deleted_at IS NOT OLD.deleted_at
    BEGIN DELETE FROM account_recovery_codes WHERE user_id=NEW.id; END`);
  // An administrator or support account opens more than its own balance: only an administrator resets those.
  const available = (user) => !isGuest(user) && !user.is_admin && !user.staff_role;

  function status(user) {
    const row = db.prepare('SELECT created_at FROM account_recovery_codes WHERE user_id=?').get(user.id);
    return { available: available(user), active: !!row, createdAt: row?.created_at ?? null };
  }
  /** Make a code, replacing any earlier one. It is shown to the player once and never stored. */
  function issue(user) {
    if (!available(user)) fail('Recovery codes are not available for this account.', 403);
    const code = newCode();
    db.prepare('INSERT INTO account_recovery_codes VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash,created_at=excluded.created_at')
      .run(user.id, hashCode(code), new Date(now()).toISOString());
    return code;
  }
  /** The account this code opens, or null. Never says which part was wrong. */
  function find(login, code) {
    if (typeof login !== 'string' || typeof code !== 'string') return null;
    // The same names as signing in: an exact account ID first, then a nickname.
    const name = login.trim().toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE lower(login)=? AND deleted_at IS NULL').get(name)
      || db.prepare('SELECT * FROM users WHERE lower(nick)=? AND deleted_at IS NULL').get(name);
    const row = user && db.prepare('SELECT code_hash FROM account_recovery_codes WHERE user_id=?').get(user.id);
    return row && !user.banned && available(user) && sameHash(row.code_hash, hashCode(code)) ? user : null;
  }
  const cancel = (userId) => db.prepare('DELETE FROM account_recovery_codes WHERE user_id=?').run(userId).changes > 0;
  return { status, issue, find, cancel, wrong: WRONG, minPasswordLength: MIN_PASSWORD_LENGTH };
}
