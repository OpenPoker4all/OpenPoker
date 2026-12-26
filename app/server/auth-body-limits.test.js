// SPDX-License-Identifier: AGPL-3.0-only
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';

const OVER_AUTH_BODY_LIMIT = 17 * 1024;
const PASSWORD = 'correct-password';

let srv;
before(async () => {
  srv = await startServer({
    env: {
      GGPOKER_TRUST_PROXY: '1', GGPOKER_TRUSTED_PROXY_IPS: '127.0.0.1',
      GGPOKER_LOGIN_IP_LIMIT: '30',
    },
  });
});
after(async () => { await srv.stop(); });

const post = (path, body, ip) => srv.post(path, { body, headers: { 'x-forwarded-for': ip } });

for (const path of ['/api/auth/login', '/api/auth/register']) {
  test(`${path} refuses an oversized body`, async () => {
    const res = await post(path, { login: 'a'.repeat(OVER_AUTH_BODY_LIMIT), password: PASSWORD }, '203.0.113.41');
    assert.equal(res.status, 413);
  });
}

test('an over-long login name is never kept as a rate-limit key', async () => {
  const login = 'b'.repeat(81);
  // Eleven tries from separate addresses: a stored key would answer 429 after ten.
  for (let i = 0; i < 11; i++) {
    const res = await post('/api/auth/login', { login, password: PASSWORD }, `203.0.113.${100 + i}`);
    assert.equal(res.status, 400);
    assert.equal(res.data.error, 'Invalid account ID or password');
  }
});

test('over-long login names still count against the address that sends them', async () => {
  const ip = '203.0.113.42';
  for (let i = 0; i < 30; i++) {
    assert.equal((await post('/api/auth/login', { login: `${i}${'c'.repeat(81)}`, password: PASSWORD }, ip)).status, 400);
  }
  assert.equal((await post('/api/auth/login', { login: 'd'.repeat(81), password: PASSWORD }, ip)).status, 429);
});

test('a malformed sign-in answers the same for real and unknown accounts, and is counted', async () => {
  const login = 'malformed_target';
  assert.equal((await post('/api/auth/register', { login, nick: 'Malformed', password: PASSWORD }, '203.0.113.45')).status, 200);
  const unconvertible = { toString: 1 };
  const ip = '203.0.113.46';
  const bodies = [
    { login, password: unconvertible }, { login: 'no_such_account', password: unconvertible },
    { login: unconvertible, password: PASSWORD }, { login, password: [PASSWORD] }, { login },
  ];
  for (let i = 0; i < 30; i++) {
    const res = await post('/api/auth/login', bodies[i % bodies.length], ip);
    assert.equal(res.status, 400);
    assert.equal(res.data.error, 'Invalid account ID or password');
  }
  assert.equal((await post('/api/auth/login', { login, password: unconvertible }, ip)).status, 429);
  const nullBody = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.48' }, body: 'null',
  });
  assert.equal(nullBody.status, 400);
  // Malformed tries must not lock the account for its owner.
  assert.equal((await post('/api/auth/login', { login, password: PASSWORD }, '203.0.113.47')).status, 200);
});

test('an account with the longest nickname an administrator can set can still sign in by it', async (t) => {
  const login = 'long_nickname';
  const nick = 'n'.repeat(80);
  assert.equal((await post('/api/auth/register', { login, nick: 'Short', password: PASSWORD }, '203.0.113.44')).status, 200);
  const db = openFixtureDb(srv.dataDir);
  t.after(() => db.close());
  db.prepare('UPDATE users SET nick=? WHERE login=?').run(nick, login);
  assert.equal((await post('/api/auth/login', { login: nick, password: PASSWORD }, '203.0.113.44')).status, 200);
});

test('ordinary sign-up and sign-in still work', async () => {
  const login = 'e'.repeat(24);
  assert.equal((await post('/api/auth/register', { login, nick: 'Ordinary', password: PASSWORD }, '203.0.113.43')).status, 200);
  assert.equal((await post('/api/auth/login', { login, password: PASSWORD }, '203.0.113.43')).status, 200);
});
