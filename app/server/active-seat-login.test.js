import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';
import { signInDestination } from '../src/lib/entryRoute.ts';

const tableId = 'nlh-bronze-01';
test('a live seat takes precedence over Admin, Club and interrupted navigation', () => {
  for (const is_admin of [true, false]) {
    const user = { is_admin, clubs: [{ slug: 'players-room' }], activeTableId: tableId };
    assert.equal(signInDestination('/login?returnTo=marketplace', user, '/'), '/table/nlh-bronze-01?resume=1');
    assert.equal(signInDestination('/login', { ...user, activeTableId: '../invalid' }, '/'), is_admin ? '/admin' : '/c/players-room');
  }
});

test('a replacement login returns the existing seat without a second debit, never a spectator seat', async () => {
  const srv = await startServer();
  const body = { login: 'admin', password: 'admin123' };
  const login = async () => (await srv.post('/api/auth/login', { body })).data;
  try {
    const first = await login();
    const before = await srv.balance(first.token);
    const socket = srv.socket(first.token);
    await socket.opened;
    socket.send({ type: 'join_table', tableId, buyin: 2000 });
    const joined = await socket.nextType('joined');
    assert.equal(typeof joined.seat, 'number');
    const next = await login();
    assert.equal(next.user.activeTableId, tableId);
    assert.equal((await srv.get('/api/me', { token: first.token })).status, 401);
    const replacement = srv.socket(next.token);
    await replacement.opened;
    replacement.send({ type: 'join_table', tableId, rejoin: true });
    assert.equal((await replacement.nextType('joined')).seat, joined.seat);
    assert.equal(await srv.balance(next.token), before - 2000);
    replacement.send({ type: 'join_table', tableId: 'nlh-bronze-02', rejoin: true });
    assert.equal((await replacement.nextType('joined')).observe, true);
    assert.equal(await srv.balance(next.token), before - 2000);
  } finally { await srv.stop(); }
});
