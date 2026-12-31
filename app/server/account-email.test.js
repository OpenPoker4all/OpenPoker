// SPDX-License-Identifier: AGPL-3.0-only
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { openFixtureDb, sleep, startServer } from './test-helpers.js';
import { createMailer } from './mailer.js';

const PASSWORD = 'first-password', NEW_PASSWORD = 'second-password';
const ORIGIN = 'https://play.example';
const outbox = [];
let srv, db, mail, mailStatus = 200;
before(async () => {
  mail = http.createServer((req, res) => {
    let text = '';
    req.on('data', (part) => { text += part; });
    req.on('end', () => {
      if (mailStatus === 200) outbox.push({ key: req.headers.authorization, ...JSON.parse(text) });
      res.writeHead(mailStatus, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((resolve) => mail.listen(0, '127.0.0.1', resolve));
  srv = await startServer({ env: {
    GGPOKER_TRUST_PROXY: '1', GGPOKER_TRUSTED_PROXY_IPS: '127.0.0.1', RESEND_API_KEY: 'test-only', OPENPLAYERS_LINK_ORIGIN: ORIGIN,
    OPENPLAYERS_MAIL_FROM: 'OpenPlayers <no-reply@play.example>', RESEND_API_URL: `http://127.0.0.1:${mail.address().port}/emails`, OPENPLAYERS_MAIL_DAILY_LIMIT: '1000' } });
  db = openFixtureDb(srv.dataDir);
});
after(async () => { db.close(); await srv.stop(); mail.closeAllConnections(); mail.close(); });

let network = 0;
const newIp = () => `203.0.113.${++network}`;
const post = (path, body, { ip = newIp(), token, headers } = {}) => srv.post(path, { body, token, headers: { 'x-forwarded-for': ip, ...headers } });
const ok = async (call) => { const res = await call; assert.equal(res.status, 200, JSON.stringify(res.data)); return res.data; };
const register = (login, email) => ok(post('/api/auth/register', { login, nick: login, password: PASSWORD, email }));
const mailsTo = (address) => outbox.filter((m) => m.to.includes(address));
const nextMail = async (address, count = 1) => {
  for (let i = 0; i < 60 && mailsTo(address).length < count; i++) await sleep(50);
  assert.equal(mailsTo(address).length, count, address);
  return mailsTo(address).at(-1);
};
const tokenIn = (message, page) => {
  const found = message.text.match(new RegExp(`${ORIGIN}/#/${page}\\?token=([A-Za-z0-9_-]{43})`));
  assert.ok(found, message.text);
  return found[1];
};
const emailStatus = (token) => ok(srv.get('/api/account/email', { token }));
const setEmail = (token, email, password = PASSWORD) => post('/api/account/email', { email, password }, { token });
const confirm = (token, password = PASSWORD) => post('/api/auth/email/confirm', { token, password });
/** As if the last link was mailed a while ago: a fresh one is not replaced. */
const ageLink = (userId) => db.prepare("UPDATE email_links SET expires_at=strftime('%Y-%m-%dT%H:%M:%fZ', expires_at, '-6 minutes') WHERE user_id=?").run(userId);
const forgot = (login, options) => post('/api/auth/forgot', { login }, options);
const reset = (token, password = NEW_PASSWORD) => post('/api/auth/reset', { token, password });
const signIn = async (login, password) => (await post('/api/auth/login', { login, password })).status;
async function confirmed(login, email = `${login}@mail.example`) {
  const { token, user } = await register(login);
  await ok(setEmail(token, email));
  await ok(confirm(tokenIn(await nextMail(email), 'confirm-email')));
  return { token, user, email };
}
const resetToken = async (login, email, count = 2) => { await ok(forgot(login)); return tokenIn(await nextMail(email, count), 'reset-password'); };

test('a player confirms an address, then a mailed link sets a new password once and signs out every device', async () => {
  const { token, user, email } = await confirmed('mail_reset');
  assert.deepEqual(await emailStatus(token), { enabled: true, available: true, email, confirmed: true });
  const link = await resetToken('Mail_Reset', email);
  assert.equal((await ok(reset(link))).user.id, user.id);
  assert.equal((await srv.get('/api/auth/session', { token })).data.authenticated, false);
  assert.deepEqual([await signIn('mail_reset', PASSWORD), await signIn('mail_reset', NEW_PASSWORD)], [400, 200]);
  assert.equal((await reset(link)).status, 400, 'a link works once');
  const actions = db.prepare('SELECT action FROM audit_log WHERE actor=? ORDER BY id').all('mail_reset').map((r) => r.action);
  for (const action of ['email_confirmed', 'password_reset_link_sent', 'password_reset_by_email']) assert.ok(actions.includes(action), action);
});

test('the address itself works in place of the account ID, in any case', async () => {
  const { email } = await confirmed('by_address');
  assert.equal((await reset(await resetToken(email.toUpperCase(), email))).status, 200);
});

test('two resets sent together with one link: only one works', async () => {
  const { email } = await confirmed('twice');
  const link = await resetToken('twice', email);
  const answers = await Promise.all([reset(link, 'password-one'), reset(link, 'password-two')]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 400]);
});

test('an address that was never confirmed gets no reset link', async () => {
  const { token } = await register('unconfirmed', 'typo@mail.example');
  await nextMail('typo@mail.example'); // Only the confirmation sent at sign-up.
  assert.equal((await emailStatus(token)).confirmed, false);
  await ok(forgot('unconfirmed'));
  await ok(forgot('typo@mail.example'));
  await sleep(300);
  assert.equal(mailsTo('typo@mail.example').length, 1);
});

test('asking for a link answers the same for every account, and is limited for each network and account', async () => {
  const { user, email } = await confirmed('asked_often');
  const answers = [];
  for (const name of ['asked_often', 'nobody_here', 'nobody@mail.example', 'admin', '', { a: 1 }]) answers.push(await forgot(name));
  assert.equal(new Set(answers.map((a) => `${a.status} ${JSON.stringify(a.data)}`)).size, 1);
  for (let i = 0; i < 3; i++) assert.equal((await forgot('asked_often')).status, 200);
  await sleep(300);
  assert.equal(mailsTo(email).length, 1 + 1, 'one confirmation, and one link while it is fresh');
  for (let i = 0; i < 5; i++) { ageLink(user.id); await forgot('asked_often'); await sleep(100); }
  assert.equal(mailsTo(email).length, 1 + 3, 'at most three links in half an hour');
  const ip = newIp();
  for (let i = 0; i < 10; i++) assert.equal((await forgot('nobody_here', { ip })).status, 200);
  assert.equal((await forgot('nobody_here', { ip })).status, 429);
});

test('links are stored only as a hash, a newer one replaces the older, and they expire', async () => {
  const { user, email } = await confirmed('hash_only');
  const first = await resetToken('hash_only', email);
  ageLink(user.id);
  const second = await resetToken('hash_only', email, 3);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM email_links').all()).includes(second));
  assert.equal((await reset(first)).status, 400);
  assert.equal((await reset(second, 'short')).status, 400);
  db.prepare("UPDATE email_links SET expires_at='2020-01-01T00:00:00.000Z' WHERE user_id=?").run(user.id);
  assert.equal((await reset(second)).status, 400);
});

test('one kind of link cannot be used as the other', async () => {
  const { email } = await confirmed('kinds');
  assert.equal((await confirm(await resetToken('kinds', email))).status, 400);
  await register('kinds_two', 'kinds_two@mail.example');
  assert.equal((await reset(tokenIn(await nextMail('kinds_two@mail.example'), 'confirm-email'))).status, 400);
});

test('a password change, lock, role, new address or sign-out by an administrator cancels a link', async () => {
  const { user, email } = await confirmed('cancelled');
  const changes = [['banned=1', 'banned=0'], ['is_admin=1', 'is_admin=0'], ["staff_role='support'", 'staff_role=NULL'], ["password='x:00'", null]];
  for (const [i, [set, undo]] of changes.entries()) {
    const link = 'A'.repeat(42) + i;
    db.prepare('DELETE FROM email_links WHERE user_id=?').run(user.id);
    db.prepare("INSERT INTO email_links (token_hash,user_id,kind,email,expires_at) VALUES (?,?,'reset',?,'2999-01-01T00:00:00.000Z')")
      .run(createHash('sha256').update(link).digest('hex'), user.id, email);
    db.exec(`UPDATE users SET ${set} WHERE id=${user.id}`);
    assert.equal((await reset(link)).status, 400, set);
    if (undo) db.exec(`UPDATE users SET ${undo} WHERE id=${user.id}`);
    assert.equal((await reset(link)).status, 400, `after ${set}: stays cancelled`);
  }
  const again = await confirmed('cancelled_two');
  const admin = await srv.login('admin', 'admin123');
  const link = await resetToken('cancelled_two', again.email);
  await ok(srv.post(`/api/admin/users/${again.user.id}`, { token: admin, body: { action: 'revoke_sessions' } }));
  assert.equal((await reset(link)).status, 400);
  assert.equal(db.prepare('SELECT count(*) n FROM confirmed_emails WHERE user_id=?').get(again.user.id).n, 0, 'whoever is signed out may have confirmed the address');
  await ok(setEmail((await ok(post('/api/auth/login', { login: 'cancelled_two', password: PASSWORD }))).token, again.email));
  await ok(confirm(tokenIn(await nextMail(again.email, 3), 'confirm-email')));
  const later = await resetToken('cancelled_two', again.email, 4);
  db.prepare("UPDATE users SET email='someone@else.example' WHERE id=?").run(again.user.id);
  assert.equal((await reset(later)).status, 400);
  assert.equal(db.prepare('SELECT count(*) n FROM confirmed_emails WHERE user_id=?').get(again.user.id).n, 0, 'an address set by someone else is not confirmed');
});

test('changing the address needs the password, waits for the new link and tells the old address', async () => {
  const { token, email } = await confirmed('moves');
  assert.equal((await setEmail(token, 'new@mail.example', 'wrong')).status, 400);
  for (const bad of ['not an address', 'a@b', 'a@b.example\nBcc: x@y.example', `${'a'.repeat(120)}@b.example`, { a: 1 }]) assert.equal((await setEmail(token, bad)).status, 400);
  assert.equal((await setEmail(undefined, 'new@mail.example')).status, 401);
  await ok(setEmail(token, 'new@mail.example'));
  assert.equal((await emailStatus(token)).email, email, 'nothing changes until the new address answers');
  await ok(confirm(tokenIn(await nextMail('new@mail.example'), 'confirm-email')));
  assert.deepEqual(await emailStatus(token), { enabled: true, available: true, email: 'new@mail.example', confirmed: true });
  assert.match((await nextMail(email, 2)).subject, /changed/i);
});

test('a stranger who receives the link for a mistyped address cannot confirm it', async () => {
  const { token } = await register('mistyped', 'stranger@mail.example');
  const link = tokenIn(await nextMail('stranger@mail.example'), 'confirm-email');
  for (const guess of ['a-guess', null, { a: 1 }]) assert.equal((await confirm(link, guess)).status, 400);
  assert.equal((await emailStatus(token)).confirmed, false);
  assert.ok(!mailsTo('stranger@mail.example')[0].text.includes('mistyped'), 'mail to an unconfirmed address repeats nothing the sender typed');
  await ok(confirm(link));
});

test('a reset by an administrator or with a recovery code removes the address an intruder may have confirmed', async () => {
  const admin = await srv.login('admin', 'admin123');
  const first = await confirmed('intruded');
  await ok(srv.post(`/api/admin/users/${first.user.id}`, { token: admin, body: { action: 'resetpw', password: 'by-the-admin' } }));
  const second = await confirmed('intruded_two');
  const { code } = await ok(post('/api/account/recovery', { password: PASSWORD }, { token: second.token }));
  await ok(post('/api/auth/recover', { login: 'intruded_two', code, password: NEW_PASSWORD }));
  for (const { user, email } of [first, second]) {
    await ok(forgot(email)); await ok(forgot(user.login));
    await sleep(150);
    assert.equal(mailsTo(email).length, 1, user.login);
  }
});

test('confirmations are limited for each account, and a reset still goes out', async () => {
  const { token, email } = await confirmed('mails_many');
  const answers = [];
  for (let i = 0; i < 6; i++) answers.push((await setEmail(token, `many${i}@mail.example`)).status);
  assert.deepEqual(answers, [200, 200, 200, 200, 429, 429]);
  await resetToken('mails_many', email);
});

test('one address belongs to one account', async () => {
  const { email } = await confirmed('owns_it');
  const { token } = await register('wants_it');
  await ok(setEmail(token, email.toUpperCase()));
  assert.equal((await confirm(tokenIn(await nextMail(email.toUpperCase()), 'confirm-email'))).status, 409);
  assert.equal((await emailStatus(token)).confirmed, false);
});

test('guests, administrators and support staff cannot use email links', async () => {
  const guest = await ok(post('/api/auth/guest', {}));
  assert.equal((await emailStatus(guest.token)).available, false);
  assert.equal((await setEmail(guest.token, 'g@mail.example')).status, 403);
  assert.equal((await emailStatus(await srv.login('admin', 'admin123'))).available, false);
});

test('the link never follows the address the request came in on', async () => {
  const { email } = await confirmed('host_trick');
  await forgot('host_trick', { headers: { 'x-forwarded-host': 'evil.example' } });
  const message = await nextMail(email, 2);
  assert.ok(!JSON.stringify(message).includes('evil.example'));
  assert.equal(message.key, 'Bearer test-only');
  assert.equal(message.from, 'OpenPlayers <no-reply@play.example>');
});

test('a mail service that refuses is reported to a player confirming, and hidden from someone asking for a link', async () => {
  const { token, email } = await confirmed('no_mail');
  mailStatus = 500;
  try {
    assert.equal((await setEmail(token, 'later@mail.example')).status, 502);
    await ok(forgot('no_mail'));
    await sleep(300);
  } finally { mailStatus = 200; }
  assert.equal(mailsTo(email).length, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM audit_log WHERE actor='no_mail' AND action='password_reset_link_failed'").get().n, 1);
  await resetToken('no_mail', email); // The next request is not held back by the link that never left.
});

test('without a mail service the feature is off', async () => {
  const plain = await startServer({ env: { RESEND_API_KEY: '' } });
  try {
    const { token } = (await plain.post('/api/auth/register', { body: { login: 'plain', nick: 'plain', password: PASSWORD, email: 'plain@mail.example' } })).data;
    assert.equal((await plain.get('/api/account/email', { token })).data.enabled, false);
    assert.equal((await plain.post('/api/auth/forgot', { body: { login: 'plain' } })).status, 503);
    assert.equal((await plain.post('/api/account/email', { token, body: { email: 'a@b.example', password: PASSWORD } })).status, 503);
    assert.equal((await plain.get('/api/auth/forgot')).data.enabled, false);
  } finally { await plain.stop(); }
  assert.equal((await srv.get('/api/auth/forgot')).data.enabled, true);
});

test('the mailer needs a safe link address, stops at its daily limit and never logs an address', async () => {
  const lines = [], calls = [];
  const make = (env, answer = { ok: true }) => createMailer({
    env: { RESEND_API_KEY: 'k', OPENPLAYERS_MAIL_FROM: 'a@b.example', OPENPLAYERS_LINK_ORIGIN: ORIGIN, ...env },
    fetch: async (...args) => { calls.push(args); return answer; }, log: (line) => lines.push(line) });
  for (const bad of ['http://play.example', 'javascript:alert(1)', '', 'https://play.example/path']) assert.equal(make({ OPENPLAYERS_LINK_ORIGIN: bad }).enabled, false, bad);
  assert.equal(make({ RESEND_API_KEY: '' }).enabled, false);
  const small = make({ OPENPLAYERS_MAIL_DAILY_LIMIT: '2' });
  const message = { to: 'secret@mail.example', subject: 's', text: 't' };
  assert.deepEqual([await small.send(message), await small.send(message), await small.send(message)], [true, true, false]);
  assert.equal(calls.length, 2);
  const shared = make({ OPENPLAYERS_MAIL_DAILY_LIMIT: '10' }), toStranger = { ...message, isConfirmation: true };
  const sent = [];
  for (let i = 0; i < 6; i++) sent.push(await shared.send(toStranger));
  assert.deepEqual(sent, [true, true, true, true, false, false], 'confirmations may use 4 of 10');
  assert.deepEqual([shared.hasRoom({ isConfirmation: true }), shared.hasRoom()], [false, true]);
  assert.equal(await shared.send(message), true, 'the rest is kept for resets');
  assert.equal(await make({}, { ok: false, status: 422 }).send(message), false);
  assert.ok(lines.length > 0 && !lines.join().includes('secret@'));
});
