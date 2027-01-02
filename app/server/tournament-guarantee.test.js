// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb } from './test-helpers.js';
import { bubblePlace, payoutTable } from './tournament.js';
import { ggPayoutTable, ggPaidPlaces, addToTopPlaces } from './gg-tournament-rules.js';

test('harmonic shares do not transfer an exact chip from third place to first', () => {
  for (const n of [7, 19]) {
    assert.deepEqual(payoutTable(n, 209).map(r => r.amount), [114, 57, 38]);
    assert.deepEqual(payoutTable(n, 210).map(r => r.amount), [115, 57, 38]);
  }
});

test('a one-chip pool has one paid place, but zero-chip satellite tickets still count', () => {
  assert.equal(ggPaidPlaces(4, {prizePool: 1}), 1);
  assert.equal(ggPaidPlaces(4, {prizePool: 0}), 0);
  const base = ggPayoutTable(4, 0, {includeUnpaid: true});
  assert.deepEqual(addToTopPlaces(base, 8, 2).map(p => p.amount), [4, 4]);
  for (const table of [ggPayoutTable, payoutTable]) {
    const ladder = table(4, 1);
    assert.deepEqual(ladder, [{ place: 1, amount: 1 }]);
    assert.equal(bubblePlace(ladder), 2);
    assert.equal(table(4, 0, {mode:'SATELLITE', ticket:'Final'})[0].ticket, 'Final');
  }
});

test('guarantee edits and list pools follow the funded event', async t => {
  const srv = await startServer();
  const db = openFixtureDb(srv.dataDir);
  t.after(async () => { db.close(); await srv.stop(); });
  const token = await srv.login('admin', 'admin123');
  const event = { id: 'floor-check', name: 'Floor check', format: 'NLH', game: 'holdem',
    mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 5001, play_money: 1, max_players: 80,
    status: 'registering', start_at: new Date(Date.now() + 3600000).toISOString() };
  const path = '/api/tournaments/' + event.id;
  const save = gtd => srv.post('/api/admin/tournaments', {token, body: {...event, gtd}});
  const detail = async () => (await srv.get(path, {token})).data;
  const list = async () => (await srv.get('/api/tournaments', {token})).data.tournaments.find(r => r.id === event.id);
  const locked = async () => (await srv.get('/api/admin/tournaments', {token})).data.tournaments.find(r => r.id === event.id).guaranteeLocked;
  assert.equal((await save(3000)).status, 200);
  assert.equal(await locked(), false);
  assert.equal((await save(5001)).status, 200);
  for (const login of ['FloorA', 'FloorB', 'FloorC', 'FloorD']) {
    const user = await srv.post('/api/auth/register', {body: {login, nick: login, password: 'fixture-only-123'}});
    assert.equal(user.status, 200);
    assert.equal((await srv.post(path + '/register', {token: user.data.token, body: {}})).status, 200);
  }
  await t.test('a reduction after entry is rejected, unchanged terms are accepted', async () => {
    assert.equal(await locked(), true);
    assert.equal((await save(2700)).status, 409);
    assert.equal((await detail()).prizePool, 5001);
    assert.equal((await save(5001)).status, 200);
  });
  await t.test('running awards cannot diverge from the advertised guarantee', async () => {
    db.prepare("UPDATE tournaments SET status='running',gtd=5001 WHERE id=?").run(event.id);
    assert.equal((await save(9001)).status, 409);
    const d = await detail();
    assert.equal(d.prizePool, 5001);
    assert.equal(d.payouts.reduce((sum, p) => sum + p.amount, 0), 5001);
  });
  await t.test('ordinary fees and GG add-ons are in the authoritative list totals', async () => {
    db.prepare("UPDATE tournaments SET status='registering',gtd=2500 WHERE id=?").run(event.id);
    assert.equal((await list()).prizePool, 4400);
    db.prepare("UPDATE tournaments SET payout_curve='gg',gtd=4200,extra_prize_pool=1000 WHERE id=?").run(event.id);
    assert.equal((await list()).prizePool, 5000);
    assert.equal((await detail()).prizePool, 5000);
  });
});
