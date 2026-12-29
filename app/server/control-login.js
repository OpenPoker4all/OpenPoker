// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Who has entered their password recently. A stolen or forgotten open session can look around, but
 * cannot take a high-risk action. Kept in memory: after a restart people simply confirm again.
 */
import { createHash } from 'node:crypto';

export const CONFIRM_ROUTE = '/api/admin/confirm-login';
export const CONFIRM_WINDOW_MS = 10 * 60 * 1000;
export const CONFIRM_REFUSAL = Object.freeze({ status: 403, body: Object.freeze({ error: 'Enter your password to continue.', code: 'confirm_login' }) });
const keyOf = (token) => createHash('sha256').update(String(token)).digest('hex');

export function createRecentLogins({ now = Date.now, windowMs = CONFIRM_WINDOW_MS } = {}) {
  let until = new Map();
  return {
    confirm(token) {
      const at = now();
      until = new Map([...until].filter(([, end]) => end > at)).set(keyOf(token), at + windowMs);
      return at + windowMs;
    },
    isConfirmed: (token) => Boolean(token) && (until.get(keyOf(token)) ?? 0) > now(),
  };
}

/**
 * POST /api/admin/confirm-login { password }. Wrong passwords count toward the same limits as signing in,
 * and are recorded.
 */
export function createConfirmLogin({ db, json, requireAdmin, tokenOf, checkPassword, takeTurn, clientKeyOf, limiter, recent }) {
  const audit = db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)');
  return async function confirmLogin(req, res, body) {
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
    return takeTurn(async () => {
      const actor = requireAdmin(req, res);
      if (!actor) return undefined;
      const account = actor.login.toLowerCase();
      if (limiter.isBlocked(account)) return json(res, 429, { error: 'Too many failed attempts. Try again in a few minutes.' });
      if (typeof body?.password !== 'string' || !await checkPassword(body.password, actor.password)) {
        limiter.record(account);
        audit.run(actor.login, 'confirm_login_failed', `user ${actor.id}`);
        return json(res, 400, { error: 'That password is not right.', code: 'wrong_password' });
      }
      const current = requireAdmin(req, res); // The account may have lost its role or password meanwhile.
      if (!current) return undefined;
      if (current.password !== actor.password) return json(res, 409, { error: 'The password was changed. Sign in again.' });
      return json(res, 200, { ok: true, until: new Date(recent.confirm(tokenOf(req))).toISOString() });
    }, clientKeyOf(req));
  };
}
