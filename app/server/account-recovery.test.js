// SPDX-License-Identifier: AGPL-3.0-only
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openFixtureDb, sleep, startServer } from './test-helpers.js';

const PASSWORD = 'first-password', NEW_PASSWORD = 'second-password';
let srv, db;
before(async () => {
  srv = await startServer({ env: { GGPOKER_TRUST_PROXY: '1', GGPOKER_TRUSTED_PROXY_IPS: '127.0.0.1' } });
  db = openFixtureDb(srv.dataDir);
});
after(async () => { db.close(); await srv.stop(); });

let network = 0;
const newIp = () => `203.0.113.${++network}`;
const post = (path, body, { ip = newIp(), token } = {}) => srv.post(path, { body, token, headers: { 'x-forwarded-for': ip } });
const ok = async (call) => { const res = await call; assert.equal(res.status, 200, JSON.stringify(res.data)); return res.data; };
const register = (login) => ok(post('/api/auth/register', { login, nick: login, password: PASSWORD }));
const rename = (id, nick) => db.prepare('UPDATE users SET nick=? WHERE id=?').run(nick, id);
const makeCode = async (token, password = PASSWORD) => (await ok(post('/api/account/recovery', { password }, { token }))).code;
const recover = (login, code, password = NEW_PASSWORD, options) => post('/api/auth/recover', { login, code, password }, options);
const signIn = async (login, password) => (await post('/api/auth/login', { login, password })).status;

test('a recovery code sets a new password, signs out every device and works once', async () => {
  const { token } = await register('recover_me');
  assert.deepEqual((await srv.get('/api/account/recovery', { token })).data, { available: true, active: false, createdAt: null });
  const code = await makeCode(token);
  assert.match(code, /^([A-Z2-9]{5}-){3}[A-Z2-9]{5}$/);
  assert.equal((await srv.get('/api/account/recovery', { token })).data.active, true);
  // Typed in lower case, with spaces, by account ID in another case.
  const back = await ok(recover('Recover_Me', ` ${code.toLowerCase().replaceAll('-', ' ')} `));
  assert.ok(back.token);
  assert.equal(back.user.login, 'recover_me');
  assert.equal((await srv.get('/api/auth/session', { token })).data.authenticated, false);
  assert.equal(await signIn('recover_me', PASSWORD), 400);
  assert.equal((await recover('recover_me', code)).status, 400);
  assert.equal(back.recoveryCode, undefined);
  assert.equal((await srv.get('/api/account/recovery', { token: back.token })).data.active, false, 'the used code is gone, and the player is told');
  assert.equal(await signIn('recover_me', NEW_PASSWORD), 200);
  assert.equal((await srv.get('/api/account/recovery', { token: back.token })).status, 401);
});

test('the nickname works in place of the account ID, as it does for signing in', async () => {
  const { token, user } = await register('by_nickname');
  rename(user.id, 'Lucky Seven');
  assert.equal((await recover('lucky seven', await makeCode(token))).status, 200);
});

test('the code is stored only as a hash, and making another replaces it', async () => {
  const { token, user } = await register('two_codes');
  const first = await makeCode(token), second = await makeCode(token);
  const stored = JSON.stringify(db.prepare('SELECT * FROM account_recovery_codes WHERE user_id=?').all(user.id));
  for (const code of [first, second]) assert.ok(!stored.includes(code) && !stored.includes(code.replaceAll('-', '')));
  assert.equal((await recover('two_codes', first)).status, 400);
  assert.equal((await recover('two_codes', second)).status, 200);
});

test('making a code needs the current password, and wrong ones are limited', async () => {
  const { token } = await register('guarded');
  assert.equal((await post('/api/account/recovery', { password: PASSWORD })).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await post('/api/account/recovery', { password: 'wrong' }, { token })).status, 400);
  assert.equal((await post('/api/account/recovery', { password: PASSWORD }, { token })).status, 429);
});

test('a wrong code answers the same for real, unknown and code-less accounts, and is limited', async () => {
  const { token } = await register('has_code');
  await register('has_no_code');
  const code = await makeCode(token);
  const ip = newIp(), answers = [];
  const tries = [['has_code', 'AAAAA-AAAAA-AAAAA-AAAAA'], ['nobody_here', code], ['has_no_code', code], ['has_code', { a: 1 }], [{ a: 1 }, code], ['has_code', '']];
  for (let i = 0; i < 30; i++) answers.push(await recover(...tries[i % tries.length], NEW_PASSWORD, { ip }));
  assert.equal(new Set(answers.map((a) => `${a.status} ${a.data.error}`)).size, 1);
  assert.equal(answers[0].status, 400);
  assert.equal((await recover('has_code', code, NEW_PASSWORD, { ip })).status, 429);
  assert.equal((await recover('has_code', code, 'short')).status, 400);
  assert.equal((await recover('has_code', code)).status, 200, 'a refused new password does not use up the code');
});

test('changing or resetting the password cancels the code', async () => {
  const admin = await srv.login('admin', 'admin123');
  const { token, user } = await register('changes_password');
  const first = await makeCode(token);
  assert.equal((await ok(post('/api/password', { current: PASSWORD, next: NEW_PASSWORD }, { token }))).recoveryCancelled, true);
  assert.equal((await recover('changes_password', first)).status, 400);
  const second = await makeCode(token, NEW_PASSWORD);
  await ok(srv.post(`/api/admin/users/${user.id}`, { token: admin, body: { action: 'resetpw', password: 'by-the-admin' } }));
  assert.equal((await recover('changes_password', second)).status, 400);
});

test('guests, administrators, support staff and locked accounts cannot use a code', async () => {
  const guest = await ok(post('/api/auth/guest', {}));
  assert.equal((await srv.get('/api/account/recovery', { token: guest.token })).data.available, false);
  assert.equal((await post('/api/account/recovery', { password: 'any' }, { token: guest.token })).status, 403);
  const { token, user } = await register('promoted');
  const code = await makeCode(token);
  db.exec(`UPDATE users SET chat_muted=1,balance=balance+1 WHERE id=${user.id}`);
  assert.equal((await srv.get('/api/account/recovery', { token })).data.active, true, 'other changes leave the code alone');
  let current = code;
  for (const [set, undo] of [['is_admin=1', 'is_admin=0'], ["staff_role='support'", 'staff_role=NULL'], ['banned=1', 'banned=0'], ["deleted_at='2026-01-01'", 'deleted_at=NULL'], ["password='x:00'", null]]) {
    db.exec(`UPDATE users SET ${set} WHERE id=${user.id}`);
    assert.equal((await recover('promoted', current)).status, 400, set);
    if (!undo) break;
    db.exec(`UPDATE users SET ${undo} WHERE id=${user.id}`);
    assert.equal((await recover('promoted', current)).status, 400, `${undo}: the earlier code stays cancelled`);
    current = await makeCode(token);
  }
});

test('an administrator signing a player out everywhere also cancels the code', async () => {
  const admin = await srv.login('admin', 'admin123');
  const { token, user } = await register('signed_out');
  const code = await makeCode(token);
  await ok(srv.post(`/api/admin/users/${user.id}`, { token: admin, body: { action: 'revoke_sessions' } }));
  assert.equal((await recover('signed_out', code)).status, 400);
});

// A thief with a session and the old password could send the headers, wait for the owner to reset, then the body.
test('a request held open across a reset cannot use the old password or session', async () => {
  for (const [login, path, body] of [
    ['held_code', '/api/account/recovery', { password: PASSWORD }],
    ['held_change', '/api/password', { current: PASSWORD, next: 'the-thief-has-it' }],
  ]) {
    const { token } = await register(login);
    const code = await makeCode(token), text = JSON.stringify(body), target = new URL(path, srv.base);
    const answer = new Promise((resolve, reject) => {
      const req = http.request(target, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject);
      req.write(text.slice(0, 5));
      sleep(300).then(() => recover(login, code)).then((res) => { assert.equal(res.status, 200); req.end(text.slice(5)); }).catch(reject);
    });
    assert.equal(await answer, 401, path);
    assert.equal(await signIn(login, NEW_PASSWORD), 200, 'the owner keeps the account');
  }
});
