// A guest who creates an account keeps the account they were playing on.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, writeFixture } from './test-helpers.js';

let srv;
before(async () => {
  srv = await startServer({ env: { GGPOKER_TRUST_PROXY: '1', GGPOKER_TRUSTED_PROXY_IPS: '127.0.0.1', GGPOKER_REGISTER_LIMIT_PER_HOUR: '1' } });
});
after(async () => { await srv.stop(); });

const post = (path, ip, token, body = {}) => srv.post(path, { body, token, headers: { 'x-forwarded-for': ip } });
const guest = async (ip) => {
  const res = await post('/api/auth/guest', ip);
  assert.equal(res.status, 200);
  return res.data;
};
const signUp = (ip, token, login, extra = {}) => post('/api/auth/register', ip, token, { login, nick: login, password: 'fixturePass827', keepGuest: true, ...extra });
const me = async (token) => (await srv.get('/api/me', { token })).data.user;

test('signing up keeps the guest account, its balance and its session, and pays no second welcome bonus', async () => {
  // The network allowance is 1, so the guest has used it up: signing up must still work.
  const g = await guest('10.8.0.1');
  writeFixture(srv.dataDir, (db) => db.prepare('UPDATE users SET balance = 123456 WHERE id = ?').run(g.user.id));
  const count = () => writeFixture(srv.dataDir, (db) => db.prepare('SELECT COUNT(*) n FROM transactions WHERE user_id = ?').get(g.user.id).n);
  const rows = count();
  const res = await signUp('10.8.0.1', g.token, 'River_Kate', { nick: 'River Kate', email: 'kate@example.test' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.keptGuest, true);
  assert.equal(res.data.token, g.token);
  const user = await me(g.token);
  assert.deepEqual([user.id, user.nick, user.balance, user.is_guest], [g.user.id, 'River Kate', 123456, false]);
  assert.equal(count(), rows, 'no money moved');
  // They can come back on another device, with either name.
  for (const login of ['River_Kate', 'River Kate']) {
    const back = await post('/api/auth/login', '10.8.0.2', undefined, { login, password: 'fixturePass827' });
    assert.equal(back.status, 200, login);
    assert.equal(back.data.user.id, g.user.id);
  }
});

test('a refused name leaves the guest as it was', async () => {
  const a = await guest('10.8.0.3');
  assert.equal((await signUp('10.8.0.3', a.token, 'river_kate')).status, 400);
  assert.equal((await signUp('10.8.0.3', a.token, 'ShortPass', { password: '12345' })).status, 400);
  const user = await me(a.token);
  assert.deepEqual([user.nick, user.is_guest], [a.user.nick, true]);
});

test('only a guest session is upgraded: a registered player asking the same gets a new account', async () => {
  const g = await guest('10.8.0.4');
  assert.equal((await signUp('10.8.0.4', g.token, 'FirstName')).data.keptGuest, true);
  // No longer a guest, so the network allowance applies again.
  assert.equal((await signUp('10.8.0.4', g.token, 'SecondName')).status, 429);
  const other = await signUp('10.8.0.5', g.token, 'SecondName');
  assert.equal(other.status, 200);
  assert.equal(other.data.keptGuest, undefined);
  assert.notEqual(other.data.user.id, g.user.id);
  assert.equal((await me(g.token)).nick, 'FirstName');
});

test('without keepGuest a guest session does not change, as before', async () => {
  const g = await guest('10.8.0.6');
  const res = await signUp('10.8.0.7', g.token, 'PlainSignup', { keepGuest: undefined });
  assert.equal(res.status, 200);
  assert.notEqual(res.data.user.id, g.user.id);
  assert.equal((await me(g.token)).is_guest, true);
});

test('two sign-ups at once from one guest upgrade it once', async () => {
  const g = await guest('10.8.0.8');
  const results = await Promise.all([signUp('10.8.0.8', g.token, 'TwinOne'), signUp('10.8.0.8', g.token, 'TwinTwo')]);
  assert.deepEqual(results.map((r) => r.data.keptGuest === true).sort(), [false, true]);
  const winner = results.find((r) => r.data.keptGuest);
  assert.equal((await me(g.token)).nick, winner.data.user.nick);
});
