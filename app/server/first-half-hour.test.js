// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';
import { sliceCenter, wheelStop } from '../src/lib/rewardWheel.ts';

test('daily status describes the real wheel and stays claimed after reloading', async t => {
  const server = await startServer();
  t.after(() => server.stop());
  const { data: { token } } = await server.post('/api/auth/register', { body: {
    login: 'LocalRewards', nick: 'LocalRewards', password: 'disposable-fixture',
  } });
  const status = async () => (await server.get('/api/rewards/daily', { token })).data;
  const before = await status();
  assert.equal(before.claimed, false);
  assert.equal(before.wheel.claimed, false);
  assert.deepEqual(before.wheel.prizes, [0, 500, 1000, 2500, 5000, 10000, 25000, 100000]);
  const count = before.wheel.prizes.length;
  for (let i = 0; i < count; i++) {
    assert.equal((wheelStop(i, count) + sliceCenter(i, count)) % 360, 0);
  }
  const { data: result } = await server.post('/api/rewards/spin', { token });
  assert.equal(result.amount, before.wheel.prizes[result.index]);
  const after = await status();
  assert.equal(after.wheel.claimed, true);
  assert.equal(after.wheel.amount, result.amount);
  assert.equal(after.claimed, false);
  assert.equal((await server.post('/api/rewards/spin', { token })).status, 400);
  const gift = await server.post('/api/rewards/daily', { token });
  assert.equal(gift.status, 200);
  assert.equal((await status()).amount, gift.data.amount);
  assert.equal((await server.post('/api/rewards/daily', { token })).status, 400);
});

test('saving a guest keeps the freeroll, tickets, balance and daily claims together', async t => {
  const server = await startServer();
  t.after(() => server.stop());
  const { data: { token, user } } = await server.post('/api/auth/guest');
  const get = async path => (await server.get(path, { token })).data;
  const enter = await server.post('/api/tournaments/t11/register', { token, body: {} });
  assert.equal(enter.status, 200);
  const gift = await server.post('/api/rewards/daily', { token });
  assert.equal(gift.status, 200);
  const mission = '/api/missions/daily-tourney/claim';
  const award = await server.post(mission, { token });
  assert.equal(award.data.kind, 'TICKET');
  const upgrade = await server.post('/api/auth/register', { token, body: {
    login: 'SavedSeat', nick: 'SavedSeat', password: 'disposable-fixture', keepGuest: true,
  } });
  assert.equal(upgrade.data.keptGuest, true);
  const saved = (await get('/api/me')).user;
  assert.equal(saved.id, user.id);
  assert.equal(saved.is_guest, false);
  assert.equal(saved.balance, user.balance + gift.data.amount);
  assert.equal(saved.tickets, user.tickets + award.data.reward);
  assert.ok((await get('/api/tournaments')).registered.includes('t11'));
  assert.equal((await get('/api/rewards/daily')).claimed, true);
  assert.equal((await server.post(mission, { token })).status, 400);
  const history = (await get('/api/cashier')).transactions.filter(row => row.kind === 'mission');
  assert.deepEqual(history.map(row => [row.currency, row.amount]), [['TICKET', award.data.reward]]);
});
