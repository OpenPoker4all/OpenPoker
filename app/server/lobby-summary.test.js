// SPDX-License-Identifier: AGPL-3.0-only
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

test('the summary agrees with the full lobby and carries no table list', async () => {
  const token = await srv.login('admin', 'admin123');
  const lobby = await srv.get('/api/lobby', { token });
  const summary = await srv.get('/api/lobby/summary', { token });
  assert.equal(summary.status, 200);
  assert.deepEqual(summary.data, { online: lobby.data.online, jackpot: lobby.data.jackpot, demoAccount: lobby.data.demoAccount });
  assert.ok(lobby.data.tables.length > 0);
});

test('asking for the summary counts a signed-in player as online', async () => {
  const { data } = await srv.post('/api/auth/register', { body: { login: 'sum_a', nick: 'Sum A', password: 'secret12' } });
  const before = (await srv.get('/api/lobby/summary')).data.online;
  assert.equal((await srv.get('/api/lobby/summary', { token: data.token })).data.online, before + 1);
});

test('the long lists reach every client whole, compressed or not', async () => {
  for (const route of ['/api/lobby', '/api/tournaments']) {
    const plain = await srv.get(route, { headers: { 'accept-encoding': 'identity' } });
    assert.equal(plain.headers.get('content-encoding'), null);
    for (const encoding of ['br', 'gzip']) {
      const packed = await srv.get(route, { headers: { 'accept-encoding': encoding } });
      assert.equal(packed.headers.get('content-encoding'), encoding);
      assert.equal(packed.headers.get('vary'), 'Accept-Encoding');
      assert.deepEqual(Object.keys(packed.data), Object.keys(plain.data));
    }
  }
});
