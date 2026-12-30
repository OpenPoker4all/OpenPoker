// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { onceATurn } from './once-a-turn.js';
import { startServer } from './test-helpers.js';

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

test('callers in one turn share a result, and the next turn builds a new one', async () => {
  let built = 0;
  const read = onceATurn(() => ++built);
  assert.deepEqual([read(), read()], [1, 1]);
  await null; // still the same turn
  assert.equal(read(), 1);
  await nextTurn();
  assert.equal(read(), 2);
});

test('a failed build is not kept', () => {
  let fail = true;
  const read = onceATurn(() => { if (fail) throw new Error('busy'); return 'ok'; });
  assert.throws(read, /busy/);
  fail = false;
  assert.equal(read(), 'ok');
});

test('the shared lobby keeps each player\'s own account, private table and waiting place to themselves', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const player = async (login) => (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'disposable-lobby-pass' } })).data;
  const [host, waiting, other] = [await player('turn_host'), await player('turn_wait'), await player('turn_other')];
  const admin = await srv.login('admin', 'admin123');
  const made = await srv.post('/api/admin/tables', { token: admin,
    body: { id: 'turn-full', name: 'Turn Full', game: 'holdem', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 4000, seats: 2, sort: 0 } });
  assert.equal(made.status, 200);
  const priv = await srv.post('/api/tables/host', { token: host.token,
    body: { economy: 'play_money', name: 'Turn Private', game: 'holdem', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 4000, seats: 6 } });
  assert.equal(priv.status, 200, JSON.stringify(priv.data));
  const socket = srv.socket(other.token);
  await socket.opened;
  socket.send({ type: 'join_table', tableId: 'turn-full', buyin: 2000 });
  await socket.nextType('joined');
  const queue = srv.socket(waiting.token);
  await queue.opened;
  queue.send({ type: 'join_table', tableId: 'turn-full', buyin: 2000 });
  assert.equal((await queue.nextType('waitlist')).position, 1);

  const asks = [host, waiting, other, null, host, waiting, other, null];
  const answers = await Promise.all(asks.map((who) => srv.get('/api/lobby', { token: who?.token })));
  answers.forEach(({ status, data }, i) => {
    assert.equal(status, 200);
    assert.equal(data.user?.id ?? null, asks[i]?.user.id ?? null);
    assert.equal(data.tables.some((row) => row.private), asks[i] === host);
    const row = data.tables.find((x) => x.id === 'turn-full');
    assert.equal(row.wait, 1);
    assert.equal(row.myWait, asks[i] === waiting ? 1 : 0);
    assert.ok(data.settings && data.banners && data.rushPools && 'missions' in data && Number.isInteger(data.online));
  });
});
