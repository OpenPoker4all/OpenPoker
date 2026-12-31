// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Confirming an email address and resetting a forgotten password by email (account-email.js, mailer.js).
 *   GET  /api/account/email           whether it is on, the address and whether it is confirmed
 *   POST /api/account/email           { email, password } mail a link that confirms the address
 *   POST /api/auth/email/confirm      { token, password } the password of the account, so nobody else can confirm a mistyped address
 *   GET  /api/auth/forgot             whether links can be mailed
 *   POST /api/auth/forgot             { login } mail a reset link; the answer never says whether the account exists
 *   POST /api/auth/reset              { token, password }
 */
import { emailFrom } from './account-email.js';
import { LIMITS } from './request-limits.js';
import { hashPasswordAsync } from './password-work.js';
import { createRateLimiter } from './security.js';

const ROUTES = new Set(['/api/account/email', '/api/auth/email/confirm', '/api/auth/forgot', '/api/auth/reset']);
const OFF = 'Email is not set up on this site. Use a recovery code or contact support.';
const NOT_AVAILABLE = 'Email recovery is not available for this account.';
const BAD_LINK = 'This link no longer works. Ask for a new one.';
const TOO_MANY = 'Too many emails requested. Try again later.';

// Goes to whatever address was typed, so it repeats nothing the sender chose.
const confirmText = (link) => `Hello,

Someone asked to use this email address for an OpenPlayers account. If it was you, open this link to confirm it:

${link}

It works for 24 hours and asks for the password of the account. If it was not you, ignore this message.
`;
const resetText = (user, link) => `Hello ${user.nick},

Someone asked to reset the password of your OpenPlayers account "${user.login}". To choose a new password, open this link:

${link}

It works once, for 30 minutes. If it was not you, ignore this message: your password stays the same.
`;
const movedText = (user) => `Hello ${user.nick},

The email address of your OpenPlayers account "${user.login}" was changed. This address no longer resets its password.

If it was not you, contact support@openplayers.live now. Changing your password alone does not remove the new address.
`;

export function createAccountEmailRoutes({ db, accountEmail, mailer, json, readBody, maxBodyBytes, requireUser, passwordTurn, confirmPassword, clientKeyOf, networkFailures, minPasswordLength, openRecoveredSession }) {
  const askedByNetwork = createRateLimiter(LIMITS.emailResetPerClient);
  const resetsByAccount = createRateLimiter(LIMITS.emailResetPerAccount);
  const confirmsByAccount = createRateLimiter(LIMITS.emailConfirmPerAccount);
  const confirmsByAddress = createRateLimiter(LIMITS.emailConfirmPerAddress);
  const confirmsByNetwork = createRateLimiter(LIMITS.emailConfirmPerClient);
  const audit = (user, action) => db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(user.login, action, '');
  // After the #, the secret stays in the browser: it reaches no server log and no other site.
  const linkTo = (page, token) => `${mailer.linkOrigin}/#/${page}?token=${token}`;

  /** Count one confirmation, or refuse it. */
  function mayConfirm(user, email, clientKey) {
    const counts = [[confirmsByAccount, user.id], [confirmsByAddress, email.toLowerCase()], ...(clientKey ? [[confirmsByNetwork, clientKey]] : [])];
    if (!mailer.hasRoom({ isConfirmation: true }) || counts.some(([limiter, key]) => limiter.isBlocked(key))) return false;
    for (const [limiter, key] of counts) limiter.record(key);
    return true;
  }
  async function sendConfirmation(user, email) {
    const token = accountEmail.issue(user.id, 'confirm', email);
    return mailer.send({ to: email, subject: 'Confirm your email address', text: confirmText(linkTo('confirm-email', token)), isConfirmation: true });
  }
  /** At sign-up, for an address typed in the form. Never delays or fails the new account. */
  function welcome(user, clientKey) {
    const email = emailFrom(user.email);
    if (!mailer.enabled || !email || !mayConfirm(user, email, clientKey)) return;
    sendConfirmation(user, email).catch((error) => console.error('confirmation mail failed', error));
  }
  async function sendReset(name) {
    const target = accountEmail.resetTarget(name);
    if (!target || accountEmail.hasFreshReset(target.user.id) || resetsByAccount.isBlocked(target.user.id)) return;
    // Without room to send, leave a link that still works alone.
    if (!mailer.hasRoom()) { audit(target.user, 'password_reset_link_failed'); return; }
    resetsByAccount.record(target.user.id);
    const token = accountEmail.issue(target.user.id, 'reset', target.email);
    const sent = await mailer.send({ to: target.email, subject: 'Reset your password', text: resetText(target.user, linkTo('reset-password', token)) });
    if (!sent) accountEmail.withdraw(token);
    audit(target.user, sent ? 'password_reset_link_sent' : 'password_reset_link_failed');
  }

  async function changeAddress(req, res) {
    const caller = requireUser(req, res); if (!caller) return;
    if (!mailer.enabled) return json(res, 503, { error: OFF });
    const body = (await readBody(req, maxBodyBytes)) ?? {};
    const checked = await passwordTurn(async () => {
      const user = requireUser(req, res); if (!user) return null;
      if (!accountEmail.status(user).available) { json(res, 403, { error: NOT_AVAILABLE }); return null; }
      const email = emailFrom(body.email);
      if (!email) { json(res, 400, { error: 'Enter a valid email address' }); return null; }
      if (!await confirmPassword(res, user, body.password)) return null;
      return requireUser(req, res) ? { user, email } : null; // Signed out or locked during the check.
    }, clientKeyOf(req));
    if (!checked) return;
    const { user, email } = checked;
    if (!mayConfirm(user, email, clientKeyOf(req))) return json(res, 429, { error: TOO_MANY });
    if (!await sendConfirmation(user, email)) return json(res, 502, { error: 'The email could not be sent. Try again later.' });
    return json(res, 200, { ok: true });
  }

  async function confirmAddress(req, res) {
    const { token, password } = (await readBody(req, maxBodyBytes)) ?? {};
    const result = await passwordTurn(async () => {
      const found = accountEmail.find(token, 'confirm');
      if (!found) return null;
      return await confirmPassword(res, found.user, password) ? accountEmail.confirm(token) : { answered: true };
    }, clientKeyOf(req));
    if (result?.answered) return;
    if (!result) return json(res, 400, { error: BAD_LINK });
    if (result.taken) return json(res, 409, { error: 'This address already belongs to another account.' });
    audit(result.user, 'email_confirmed');
    json(res, 200, { ok: true });
    if (result.before && result.before.toLowerCase() !== result.email.toLowerCase()) {
      await mailer.send({ to: result.before, subject: 'Your email address was changed', text: movedText(result.user) });
    }
  }

  async function forgot(req, res) {
    if (req.method === 'GET') return json(res, 200, { enabled: mailer.enabled });
    if (!mailer.enabled) return json(res, 503, { error: OFF });
    const clientKey = clientKeyOf(req);
    if (clientKey && askedByNetwork.isBlocked(clientKey)) return json(res, 429, { error: TOO_MANY });
    if (clientKey) askedByNetwork.record(clientKey);
    const { login } = (await readBody(req, maxBodyBytes)) ?? {};
    // Answer first: neither the words nor the time taken say whether the account exists.
    json(res, 200, { ok: true });
    setImmediate(() => { sendReset(login).catch((error) => console.error('reset mail failed', error)); });
  }

  async function reset(req, res) {
    const { token, password } = (await readBody(req, maxBodyBytes)) ?? {};
    const clientKey = clientKeyOf(req);
    return passwordTurn(async () => {
      if (clientKey && networkFailures.isBlocked(clientKey)) return json(res, 429, { error: 'Too many failed attempts from your network. Try again in 15 minutes.' });
      if (typeof password !== 'string' || password.length < minPasswordLength) return json(res, 400, { error: `Password must be at least ${minPasswordLength} characters` });
      const refuse = () => {
        if (clientKey) networkFailures.record(clientKey);
        return json(res, 400, { error: BAD_LINK });
      };
      if (!accountEmail.find(token, 'reset')) return refuse();
      const hashed = await hashPasswordAsync(password);
      const found = accountEmail.find(token, 'reset'); // Cancelled or locked while the password was hashed?
      if (!found) return refuse();
      return openRecoveredSession(req, res, found.user, hashed, 'password_reset_by_email');
    }, clientKey);
  }

  async function handle(req, res, path) {
    if (!ROUTES.has(path)) return false;
    if (path === '/api/account/email' && req.method === 'GET') {
      const user = requireUser(req, res);
      if (user) json(res, 200, { enabled: mailer.enabled, ...accountEmail.status(user) });
    } else if (path === '/api/auth/forgot' && req.method === 'GET') await forgot(req, res);
    else if (req.method !== 'POST') json(res, 405, { error: 'method not allowed' });
    else if (path === '/api/account/email') await changeAddress(req, res);
    else if (path === '/api/auth/email/confirm') await confirmAddress(req, res);
    else if (path === '/api/auth/forgot') await forgot(req, res);
    else await reset(req, res);
    return true;
  }
  return { handle, welcome };
}
