// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { sharedSeats } from './shared-seats.js';
import { openFixtureDb, seatHumans, sleep, startServer, writeFixture } from './test-helpers.js';

const client = (userId, network, browser = 'Chrome') => ({ userId, network, browser });

test('only accounts at one table on one connection are paired', () => {
  const clients = [client(1, 'home'), client(2, 'home', 'Safari'), client(2, 'phone'), client(3, 'office'), client(4, 'home'), client(5, null), client(6, null), client(null, 'home')];
  const tables = [{ id: 'a', cashChips: false, players: [2, 1, 3] }, { id: 'b', cashChips: true, players: [4] }, { id: 'c', cashChips: true, players: [5, 6] }];
  assert.deepEqual(sharedSeats(tables, clients), [{ tableId: 'a', cashChips: false, userA: 1, userB: 2, sameBrowser: false }]);
  assert.equal(sharedSeats([{ id: 'a', cashChips: false, players: [1, 4] }], clients)[0].sameBrowser, true);
});

test('two seats from one connection reach the administrator, and a reviewed pair returns when it plays on', async () => {
  const srv = await startServer({ env: { GGPOKER_TRUST_PROXY: '1', GGPOKER_TRUSTED_PROXY_IPS: '127.0.0.1', GGPOKER_SHARED_SEATS_MS: '100' } });
  const sockets = [];
  try {
    const join = async (login, ip) => {
      const { data } = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' }, headers: { 'x-forwarded-for': ip } });
      const sock = await open(srv.port, data.token, ip); sockets.push(sock.ws);
      return { ...sock, id: data.user.id, token: data.token };
    };
    const players = [await join('seat_one', '203.0.113.7'), await join('seat_two', '203.0.113.7'), await join('seat_far', '198.51.100.9')];
    const tableId = openFixture(srv, (db) => db.prepare("SELECT id FROM tables WHERE id LIKE 'nlh-%' AND seats>=6 AND enabled=1 ORDER BY sb LIMIT 1").get().id);
    const bigBlind = openFixture(srv, (db) => db.prepare('SELECT bb FROM tables WHERE id=?').get(tableId).bb);
    writeFixture(srv.dataDir, (db) => db.prepare('UPDATE users SET balance=100000000 WHERE login LIKE ?').run('seat_%'));
    await seatHumans(players, tableId, bigBlind * 100);
    await sleep(400);

    const admin = (await srv.post('/api/auth/login', { body: { login: 'admin', password: 'admin123' }, headers: { 'x-forwarded-for': '192.0.2.1' } })).data.token;
    const list = async () => (await srv.get('/api/admin/shared-seats', { token: admin })).data.pairs;
    const [pair, ...others] = await list();
    assert.deepEqual([pair?.nick_a, pair?.nick_b, others.length, pair?.same_browser], ['seat_one', 'seat_two', 0, 1]);
    assert.ok(!JSON.stringify(pair).includes('203.0.113'), 'no address is stored');
    assert.equal((await srv.get('/api/admin/shared-seats', { token: players[0].token })).status, 403);

    assert.equal((await srv.post(`/api/admin/shared-seats/${pair.id}`, { token: admin })).status, 200);
    await sleep(400);
    assert.equal((await list()).length, 1, 'they still sit together');
    sockets[1].terminate();
    await sleep(300);
    await srv.post(`/api/admin/shared-seats/${pair.id}`, { token: admin });
    await sleep(300);
    assert.equal((await list()).length, 0);
    assert.equal((await srv.post('/api/admin/shared-seats/999', { token: admin })).status, 404);
  } finally { for (const ws of sockets) ws.terminate(); await srv.stop(); }
});

function openFixture(srv, read) {
  const db = openFixtureDb(srv.dataDir);
  try { return read(db); } finally { db.close(); }
}

async function open(port, token, ip) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': ip, 'user-agent': 'Chrome' } });
  const inbox = [], waiters = [];
  ws.on('message', (raw) => {
    const message = JSON.parse(String(raw));
    const i = waiters.findIndex((w) => w.accepts(message));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(message); else inbox.push(message);
  });
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  return {
    ws, send: (message) => ws.send(JSON.stringify(message)),
    next: (match) => {
      const i = inbox.findIndex(match);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => { waiters.push({ accepts: match, resolve }); setTimeout(() => reject(new Error(`no answer; last: ${JSON.stringify(inbox.at(-1))?.slice(0, 300)}`)), 5000).unref(); });
    },
  };
}
