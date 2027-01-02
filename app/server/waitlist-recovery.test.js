// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, seatHumans, sleep } from './test-helpers.js';

const id = 'queue-hu';
const group = 'holdem:50/100:2';
const tableRoute = `/api/tables/${id}/waitlist`;
const groupRoute = `/api/lobby/groups/${encodeURIComponent(group)}/waitlist`;

async function fullTable(t) {
  const srv = await startServer({ env: { GGPOKER_DISCONNECT_GRACE_MS: '1500' } });
  const sockets = [];
  t.after(async () => { await Promise.all(sockets.map(s => s.close())); await srv.stop(); });
  const admin = await srv.login('admin', 'admin123');
  const created = await srv.post('/api/admin/tables', { token: admin,
    body: { id, name: 'Queue heads up', game: 'holdem', sb: 50, bb: 100, seats: 2, min_buyin: 2000, max_buyin: 4000 } });
  assert.equal(created.status, 200);
  const tokens = await Promise.all(['one', 'two', 'three', 'four'].map(async nick => {
    const login = 'recovery_' + nick;
    const r = await srv.post('/api/auth/register', { body: { login, nick, password: 'fixture-only-123' } });
    assert.equal(r.status, 200);
    return r.data.token;
  }));
  async function connect(token) {
    const s = srv.socket(token);
    sockets.push(s);
    await s.opened;
    return s;
  }
  const a = await connect(tokens[0]);
  await seatHumans([a, await connect(tokens[1])], id, 2000);
  const mine = async token => (await srv.get('/api/waitlists/me', { token })).data;
  const row = async token => (await srv.get('/api/lobby', { token })).data.tables.find(r => r.id === id);
  const release = async token => {
    a.send({ type: 'leave_table', tableId: id });
    for (let i = 0; i < 80; i++) {
      const offer = (await mine(token)).offers[0];
      if (offer) return offer;
      await sleep(50);
    }
    assert.fail('the first waiting player should receive an offer');
  };
  return { srv, connect, mine, row, release, first: tokens[2], second: tokens[3] };
}

test('reloading a watched full table preserves position and offer priority beyond the original grace deadline', async t => {
  const { srv, connect, mine, first, second, release } = await fullTable(t);
  for (const token of [first, second]) assert.equal((await srv.post(tableRoute, { token })).data.status, 'queued');
  const watch = async () => {
    const socket = await connect(first);
    socket.send({ type: 'join_table', tableId: id, observe: true });
    await socket.nextType('joined');
    return socket;
  };
  const page = await watch();
  await page.close();
  await sleep(80);
  const reopened = await watch();
  await sleep(1750);
  assert.equal((await mine(first)).queues[0]?.position, 1);
  assert.equal((await mine(second)).queues[0].position, 2);
  assert.equal((await release(first)).queueKey, 't:' + id);
  reopened.send({ type: 'leave_table', tableId: id, acknowledge: true });
  await reopened.nextType('table_left');
  assert.equal((await mine(second)).offers[0].seat, 0);
});

test('group length is public, held availability is viewer-specific and passing immediately offers the next player the chair', async t => {
  const { srv, mine, row, first, second, release } = await fullTable(t);
  assert.equal((await srv.post(groupRoute, { token: first })).data.position, 1);
  assert.equal((await row(second)).groupWait, 1);
  assert.equal((await row()).groupWait, 1);
  assert.equal((await srv.post(groupRoute, { token: second })).data.position, 2);
  const offer = await release(first);
  assert.equal(offer.queueKey, 'g:' + group);
  assert.equal((await row(second)).heldSeats, 1);
  assert.equal((await row(first)).heldSeats, 0);
  assert.equal((await row(second)).groupWait, 1);
  assert.equal((await srv.del(groupRoute, { token: first })).data.left, true);
  assert.equal((await mine(first)).offers.length, 0);
  assert.equal((await mine(second)).offers[0].seat, offer.seat);
  assert.equal((await row(second)).groupWait, 0);
  assert.equal((await row(second)).heldSeats, 0);
});
