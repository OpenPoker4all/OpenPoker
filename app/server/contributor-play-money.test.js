// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { seatHumans, startServer } from './test-helpers.js';
import { CONTRIBUTOR_PLUGINS } from './contributor-plugins.js';

async function foldToEnd(observer, socketsById, tableId, initialState) {
  let state = initialState;
  for (let turn = 0; turn < 12 && !['ended', 'idle'].includes(state.street); turn++) {
    const actor = socketsById.get(state.actor);
    if (actor) actor.send({ type: 'action', tableId, action: 'fold', amount: 0, handNo: state.handNo, turnNo: state.turnNo });
    const previousTurn = state.turnNo;
    state = (await observer.next((message) => message.type === 'state' && message.state?.id === tableId && message.state.handNo === initialState.handNo
      && (['ended', 'idle'].includes(message.state.street) || message.state.turnNo !== previousTurn), 10000)).state;
  }
  assert.ok(['ended', 'idle'].includes(state.street), `hand ${initialState.handNo} did not finish`);
  return state;
}

test('free Play Money hosting works under paid enforcement without spending or creating Cash Chips', async (t) => {
  const srv = await startServer({ env: { GGPOKER_BIND: '127.0.0.1', GGPOKER_MARKETPLACE_ENFORCEMENT: 'enforce', GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  t.after(async () => { await srv.stop(); await rm(srv.dataDir, { recursive: true, force: true }); });
  const users = [];
  for (const login of ['sandbox_alice', 'sandbox_bob']) {
    const result = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'sandbox-password' } });
    assert.equal(result.status, 200); users.push(result.data);
  }
  const token = users[0].token;
  const tableBody = { name: 'Free Play Money', economy: 'play_money', game: 'holdem', seats: 2, sb: 50, bb: 100, min_buyin: 5000, max_buyin: 5000, rakePercent: 3, rakeCap: 100 };
  const created = await srv.post('/api/tables/host', { token, body: tableBody });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const id = created.data.id;
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  t.after(() => db.close());
  const row = db.prepare('SELECT * FROM tables WHERE id=?').get(id);
  assert.equal(row.play_money, 1); assert.equal(row.chip_economy, 0); assert.equal(row.rake_percent, 3);
  for (const route of [`/api/marketplace/billing/cash/${id}/start`, `/api/marketplace/billing/cash/${id}/rake`]) {
    const result = await srv.post(route, { token, body: route.endsWith('rake') ? { rakePercent: 5, rakeCap: 300 } : { idempotencyKey: 'cannot-bill-free' } });
    assert.equal(result.status, 409, JSON.stringify(result.data));
  }
  assert.equal((await srv.post('/api/tables/host', { token, body: { ...tableBody, economy: 'organizer' } })).status, 402);
  assert.equal((await srv.post('/api/tables/host', { token, body: { ...tableBody, economy: 'invalid' } })).status, 400);
  const spin = await srv.post('/api/tables/host', { token, body: { economy: 'play_money', game: 'spingold', stake: 5000 } });
  assert.equal(spin.status, 200, JSON.stringify(spin.data));
  const tournament = await srv.post('/api/tournaments/host', { token, body: { economy: 'play_money', name: 'Free tournament', buyin: 1000, start_at: new Date(Date.now() + 3600000).toISOString() } });
  assert.equal(tournament.status, 200, JSON.stringify(tournament.data));
  assert.equal(db.prepare('SELECT chip_economy FROM tournaments WHERE id=?').get(tournament.data.id).chip_economy, 0);
  const sockets = users.map((user) => srv.socket(user.token));
  t.after(async () => { for (const socket of sockets) if (socket.ws.readyState < 2) await socket.close(); });
  await Promise.all(sockets.map((socket) => socket.opened));
  sockets[0].send({ type: 'join_table', tableId: id, buyin: 5000 });
  await sockets[0].next((message) => message.type === 'joined' && message.tableId === id && message.seat != null);
  const state = await sockets[0].next((message) => message.type === 'state' && message.state?.players?.filter((p) => p.inHand).length === 2);
  assert.ok(state.state.players.some((player) => player.id === users[0].user.id));
  const hosted = await srv.get('/api/tables/host', { token });
  const funded = hosted.data.tables.find((table) => table.id === id).fundedSeats;
  assert.ok(funded.some((seat) => seat.userId === users[0].user.id && !seat.isBot));
  assert.ok(funded.some((seat) => seat.isBot), 'a seated free test may contain funded practice bots');
  const activeBalances = db.prepare('SELECT id,balance FROM users ORDER BY id').all();
  const activeGuard = await srv.post(`/api/tables/host/${id}/cleanup`, { token, body: {} });
  assert.equal(activeGuard.status, 409); assert.match(activeGuard.data.error, /hand is in progress/i);
  assert.deepEqual(db.prepare('SELECT id,balance FROM users ORDER BY id').all(), activeBalances, 'active-hand rejection changes no wallet');
  assert.deepEqual((await srv.get('/api/tables/host', { token })).data.tables.find((table) => table.id === id).fundedSeats, funded, 'active-hand rejection changes no seat');
  sockets[0].send({ type: 'sit_out', tableId: id, value: true });
  await foldToEnd(sockets[0], new Map([[users[0].user.id, sockets[0]]]), id, state.state);
  const settledSeats = (await srv.get('/api/tables/host', { token })).data.tables.find((table) => table.id === id).fundedSeats;
  const humanStack = settledSeats.filter((seat) => !seat.isBot).reduce((sum, seat) => sum + seat.stack, 0);
  const botStack = settledSeats.filter((seat) => seat.isBot).reduce((sum, seat) => sum + seat.stack, 0);
  const walletBeforeCleanup = db.prepare('SELECT SUM(balance) total FROM users').get().total;
  const cleanup = await srv.post(`/api/tables/host/${id}/cleanup`, { token, body: {} });
  assert.equal(cleanup.status, 200, JSON.stringify(cleanup.data));
  assert.equal(cleanup.data.seatsResolved, settledSeats.length);
  assert.equal(cleanup.data.chipsReturned, humanStack, 'human accounting returns only the human stack');
  assert.equal(cleanup.data.practiceChipsRemoved, botStack, 'bot accounting removes only synthetic practice chips');
  assert.equal(db.prepare('SELECT SUM(balance) total FROM users').get().total - walletBeforeCleanup, humanStack, 'wallet plus seated human chips is conserved');
  assert.deepEqual((await srv.get('/api/tables/host', { token })).data.tables.find((table) => table.id === id).fundedSeats, []);
  const repeatedCleanup = await srv.post(`/api/tables/host/${id}/cleanup`, { token, body: {} });
  assert.deepEqual(repeatedCleanup.data, { ok: true, seatsResolved: 0, chipsReturned: 0, practiceChipsRemoved: 0 });
  const shared = await srv.post('/api/tables/host', { token, body: { ...tableBody, name: 'Shared free test' } });
  assert.equal(shared.status, 200, JSON.stringify(shared.data));
  await seatHumans(sockets, shared.data.id, 5000);
  const sharedState = await sockets[0].next((message) => message.type === 'state' && message.state?.id === shared.data.id && message.state.players?.filter((player) => player.inHand).length === 2);
  for (const socket of sockets) socket.send({ type: 'sit_out', tableId: shared.data.id, value: true });
  await foldToEnd(sockets[0], new Map(users.map((user, index) => [user.user.id, sockets[index]])), shared.data.id, sharedState.state);
  const sharedBefore = (await srv.get('/api/tables/host', { token })).data.tables.find((table) => table.id === shared.data.id).fundedSeats;
  const sharedBalances = db.prepare('SELECT id,balance FROM users ORDER BY id').all();
  const otherHumanGuard = await srv.post(`/api/tables/host/${shared.data.id}/cleanup`, { token, body: {} });
  assert.equal(otherHumanGuard.status, 409); assert.match(otherHumanGuard.data.error, /other player.*must leave/i);
  assert.deepEqual(db.prepare('SELECT id,balance FROM users ORDER BY id').all(), sharedBalances, 'other-human rejection changes no wallet');
  assert.deepEqual((await srv.get('/api/tables/host', { token })).data.tables.find((table) => table.id === shared.data.id).fundedSeats, sharedBefore, 'other-human rejection changes no seat');
  sockets[1].send({ type: 'leave_table', tableId: shared.data.id });
  await sockets[0].next((message) => message.type === 'state' && message.state?.id === shared.data.id && !message.state.players.some((player) => player.id === users[1].user.id));
  const ownerOnly = (await srv.get('/api/tables/host', { token })).data.tables.find((table) => table.id === shared.data.id).fundedSeats;
  const ownerWalletBefore = db.prepare('SELECT balance FROM users WHERE id=?').get(users[0].user.id).balance;
  const sharedCleanup = await srv.post(`/api/tables/host/${shared.data.id}/cleanup`, { token, body: {} });
  assert.equal(sharedCleanup.status, 200, JSON.stringify(sharedCleanup.data));
  assert.equal(sharedCleanup.data.chipsReturned, ownerOnly[0].stack);
  assert.equal(db.prepare('SELECT balance FROM users WHERE id=?').get(users[0].user.id).balance - ownerWalletBefore, ownerOnly[0].stack, 'retry conserves the organizer wallet and stack');
  assert.equal((await srv.del(`/api/tables/host/${shared.data.id}`, { token })).status, 200);
  db.prepare('UPDATE tables SET play_money=0,chip_economy=1 WHERE id=?').run(id);
  assert.equal((await srv.get('/api/tables/host', { token })).data.tables.find((table) => table.id === id).play_money, 0, 'inactive tables report the persisted economy flag');
  const paidGuard = await srv.post(`/api/tables/host/${id}/cleanup`, { token, body: {} });
  assert.equal(paidGuard.status, 409); assert.match(paidGuard.data.error, /only available for free Play Money/i);
  const spinGuard = await srv.post(`/api/tables/host/${spin.data.id}/cleanup`, { token, body: {} });
  assert.equal(spinGuard.status, 409); assert.match(spinGuard.data.error, /Spin tables/i);
  db.prepare('UPDATE tables SET play_money=1,chip_economy=0 WHERE id=?').run(id);
  assert.equal((await srv.del(`/api/tables/host/${id}`, { token })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tables WHERE id=?').get(id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM organizer_billing_ledger').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM organizer_chip_journals').get().n, 0);
  const billing = await srv.get('/api/marketplace/billing/me', { token });
  assert.equal(billing.data.balance_cents, 0); assert.equal(billing.data.tables.length, 0); assert.equal(billing.data.tournaments.length, 0);
  for (const route of ['/api/marketplace/contributor', '/api/admin/marketplace/contributor']) assert.equal((await srv.get(route)).status, 401);
  assert.equal((await srv.get('/api/admin/marketplace/contributor', { token })).status, 403);
  assert.equal((await srv.post('/api/marketplace/contributor', { token, body: { pluginId: 'test-plugin', prUrl: 'https://github.com/OpenPoker4all/OpenPoker/pull/1', notes: 'Local tests passed.' } })).status, 402);
  assert.deepEqual((await srv.get('/api/marketplace/contributor/plugins')).data.plugins, CONTRIBUTOR_PLUGINS.map(plugin => ({ ...plugin, play_money_free: true })));
});

test('free seat cleanup keeps spectators subscribed to the empty table and subsequent joins', async (t) => {
  const srv = await startServer({ env: { GGPOKER_BIND: '127.0.0.1' } });
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) if (socket.ws.readyState < 2) await socket.close();
    await srv.stop();
    await rm(srv.dataDir, { recursive: true, force: true });
  });
  const users = [];
  for (const login of ['cleanup_owner', 'cleanup_watcher', 'cleanup_next']) {
    const result = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'sandbox-password' } });
    assert.equal(result.status, 200);
    users.push(result.data);
    sockets.push(srv.socket(result.data.token));
  }
  await Promise.all(sockets.map(socket => socket.opened));
  const [owner, watcher, newcomer] = sockets;
  const token = users[0].token;
  const created = await srv.post('/api/tables/host', { token, body: {
    name: 'Observer test', economy: 'play_money', game: 'holdem', seats: 2,
    sb: 50, bb: 100, min_buyin: 5000, max_buyin: 5000,
  } });
  assert.equal(created.status, 200);
  const tableId = created.data.id;
  const stateForTable = m => m.type === 'state' && m.state?.id === tableId;
  owner.send({ type: 'join_table', tableId, buyin: 5000 });
  const deal = await owner.next(m => stateForTable(m) && m.state.players.filter(p => p.inHand).length === 2);
  owner.send({ type: 'sit_out', tableId, value: true });
  await foldToEnd(owner, new Map([[users[0].user.id, owner]]), tableId, deal.state);
  watcher.send({ type: 'join_table', tableId, observe: true });
  await watcher.next(m => stateForTable(m) && m.state.players.some(p => p.id === users[0].user.id));
  const cleanup = await srv.post(`/api/tables/host/${tableId}/cleanup`, { token, body: {} });
  assert.equal(cleanup.status, 200);
  assert.ok(cleanup.data.seatsResolved > 0);
  await watcher.next(m => stateForTable(m) && m.state.players.length === 2 && m.state.players.every(p => p.empty));
  // Neither existing connection sends another join request.
  newcomer.send({ type: 'join_table', tableId, buyin: 5000 });
  for (const client of [watcher, owner]) {
    const update = await client.next(m => stateForTable(m) && m.state.players.some(p => p.id === users[2].user.id));
    assert.ok(!update.state.players.some(p => p.id === users[0].user.id));
  }
});
