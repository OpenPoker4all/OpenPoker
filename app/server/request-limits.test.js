// SPDX-License-Identifier: AGPL-3.0-only
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { openFixtureDb, sleep, startServer } from './test-helpers.js';
import { clientNetwork, createMessageBudget, SOCKETS_PER_NETWORK } from './request-limits.js';

const PASSWORD = 'correct-password';
let srv;
before(async () => {
  srv = await startServer({ env: { GGPOKER_TRUST_PROXY: '1', GGPOKER_TRUSTED_PROXY_IPS: '127.0.0.1', GGPOKER_REGISTER_LIMIT_PER_HOUR: '5', GGPOKER_LOGIN_IP_LIMIT: '30' } });
});
after(async () => { await srv.stop(); });

let network = 0;
const newIp = () => `203.0.113.${++network}`;
const post = (path, body, { ip = newIp(), token } = {}) => srv.post(path, { body, token, headers: { 'x-forwarded-for': ip } });
const register = async (login) => {
  const res = await post('/api/auth/register', { login, nick: login, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data;
};
const statuses = async (n, call) => { const seen = []; for (let i = 0; i < n; i++) seen.push((await call(i)).status); return seen; };

test('an IPv6 client is limited by its /64 network, an IPv4 client by its address', () => {
  assert.equal(clientNetwork('203.0.113.7'), '203.0.113.7');
  assert.equal(clientNetwork('2001:db8:1:2::1'), clientNetwork('2001:db8:1:2:ffff:ffff:ffff:ffff'));
  assert.notEqual(clientNetwork('2001:db8:1:2::1'), clientNetwork('2001:db8:1:3::1'));
  assert.equal(clientNetwork('::1'), clientNetwork('0:0:0:0:0:0:0:2'));
});

test('one IPv6 network cannot make more accounts by changing its address', async () => {
  const seen = await statuses(8, (i) => post('/api/auth/guest', {}, { ip: `2001:db8:9:9::${i + 1}` }));
  assert.deepEqual(seen, [200, 200, 200, 200, 200, 429, 429, 429]);
});

test('wrong passwords from one network do not lock the account for its owner', async () => {
  await register('lockout_target');
  const attacker = newIp();
  const seen = await statuses(11, () => post('/api/auth/login', { login: 'lockout_target', password: 'wrong' }, { ip: attacker }));
  assert.equal(seen.at(-1), 429);
  assert.equal((await post('/api/auth/login', { login: 'lockout_target', password: PASSWORD })).status, 200);
});

test('guesses at one account from many networks are still stopped', async () => {
  await register('spread_target');
  const seen = await statuses(101, () => post('/api/auth/login', { login: 'spread_target', password: 'wrong' }, { ip: `198.51.100.${Math.floor(++network / 1) % 250}` }));
  assert.equal(seen[99], 400);
  assert.equal(seen[100], 429);
});

test('an account ID and its nickname share one allowance', async () => {
  const { user } = await register('two_names');
  const db = openFixtureDb(srv.dataDir);
  db.prepare("UPDATE users SET nick='Second Name' WHERE id=?").run(user.id);
  db.close();
  const ip = newIp();
  const seen = await statuses(11, (i) => post('/api/auth/login', { login: i % 2 ? 'two_names' : 'second name', password: 'wrong' }, { ip }));
  assert.equal(seen.at(-1), 429);
});

test('the current password cannot be guessed through the password change', async () => {
  const { token } = await register('change_target');
  const seen = await statuses(6, () => post('/api/password', { current: 'wrong', next: 'another-password' }, { token }));
  assert.deepEqual(seen, [400, 400, 400, 400, 400, 429]);
  assert.equal((await post('/api/password', { current: PASSWORD, next: 'another-password' }, { token })).status, 429);
});

test('direct messages, reports and profile reads are limited for each player', async () => {
  const sender = await register('busy_sender'), other = await register('quiet_player');
  const limitOf = async (tries, call) => (await statuses(tries, call)).findIndex((status) => status === 429);
  assert.equal(await limitOf(25, (i) => post('/api/messages', { peerId: other.user.id, message: `hello ${i}` }, { token: sender.token })), 20);
  assert.equal(await limitOf(15, () => post('/api/reports', { targetId: other.user.id, reason: 'Spam' }, { token: sender.token })), 10);
  assert.equal(await limitOf(65, () => srv.get(`/api/users/${other.user.id}/profile`, { token: sender.token })), 60);
  assert.equal((await post('/api/messages', { peerId: sender.user.id, message: 'still fine' }, { token: other.token })).status, 200);
});

test('a socket over its message budget is warned, then closed', () => {
  let now = 0;
  const budget = createMessageBudget({ now: () => now });
  const spend = (n, type) => Array.from({ length: n }, () => budget.spend(type)).at(-1);
  assert.equal(spend(100, 'action'), 'ok');
  assert.equal(spend(1, 'action'), 'warn');
  assert.equal(spend(1, 'action'), 'drop');
  assert.equal(spend(200, 'action'), 'close');
  now += 10_000;
  assert.equal(spend(20, 'join_table'), 'ok');
  assert.equal(spend(1, 'join_table'), 'warn');
  assert.equal(spend(1, 'action'), 'ok', 'a joining limit does not stop play');
});

test('a flooding socket is closed and an ordinary one keeps working', async () => {
  const { token } = await register('socket_player');
  const open = (ip) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`${srv.base.replace('http', 'ws')}/ws`, { headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': ip } });
    ws.once('open', () => resolve(ws)); ws.once('error', reject);
  });
  const calm = await open(newIp()), flood = await open(newIp());
  const closed = new Promise((resolve) => flood.once('close', resolve));
  for (let i = 0; i < 400; i++) flood.send(JSON.stringify({ type: 'ping' }));
  assert.equal(await Promise.race([closed, sleep(5000).then(() => 'still open')]), 1008);
  const pong = new Promise((resolve) => calm.on('message', (raw) => { if (JSON.parse(raw).type === 'pong') resolve(true); }));
  calm.send(JSON.stringify({ type: 'ping' }));
  assert.equal(await Promise.race([pong, sleep(5000)]), true);
  calm.close();
});

test('one network can hold only so many sockets, and closing one makes room', async () => {
  const ip = newIp(), sockets = [];
  const open = () => new Promise((resolve) => {
    const ws = new WebSocket(`${srv.base.replace('http', 'ws')}/ws`, { headers: { 'x-forwarded-for': ip } });
    ws.once('open', () => { sockets.push(ws); resolve('open'); });
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode));
    ws.once('error', () => {});
  });
  for (let i = 0; i < SOCKETS_PER_NETWORK; i++) assert.equal(await open(), 'open');
  assert.equal(await open(), 429);
  const gone = new Promise((resolve) => sockets[0].once('close', resolve));
  sockets[0].close(); await gone; await sleep(100);
  assert.equal(await open(), 'open');
  for (const ws of sockets) ws.terminate();
});
