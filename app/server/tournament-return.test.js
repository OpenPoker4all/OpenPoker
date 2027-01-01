import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';

test('cancellation closes live play and survives a new socket joining the retired table', async () => {
  const srv = await startServer();
  const sockets = [];
  try {
    const admin = await srv.login('admin', 'admin123');
    const id = 'returned-cup';
    const created = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id, name: 'Returned cup', buyin: 1000, fee: 100, starting_stack: 1000,
      start_at: new Date(Date.now() + 3600000).toISOString(),
    } });
    assert.equal(created.status, 200);
    const route = '/api/tournaments/' + id;
    let token;
    for (const login of ['returnAlice', 'returnBob']) {
      const account = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'fixture-only-123' } });
      token = account.data.token;
      assert.equal((await srv.post(route + '/register', { token })).status, 200);
    }
    // Convert the already entered field to invite-only before seating.
    const db = openFixtureDb(srv.dataDir);
    db.prepare('UPDATE tournaments SET private=1 WHERE id=?').run(id);
    const paid = await srv.balance(token);
    srv.makeDue(id);
    const { data: { tableId } } = await srv.post(route + '/play', { token });
    async function join(session = token) {
      const socket = srv.socket(session);
      sockets.push(socket);
      await socket.opened;
      socket.send({ type: 'join_table', tableId, rejoin: true });
      return socket;
    }
    const live = await join();
    await live.nextType('joined');
    const cancelled = await srv.post('/api/admin/tournaments/' + id + '/cancel', { token: admin, body: {} });
    assert.equal(cancelled.status, 200);
    assert.equal(await srv.balance(token), paid + 1100);
    for (const socket of [live, await join()]) {
      const notice = await socket.next(m => m.type === 'tournament_cancelled', 2000);
      assert.equal(notice.tableId, tableId);
    }
    const outsider = await join(admin);
    assert.equal((await outsider.next(m => ['error', 'tournament_cancelled'].includes(m.type))).type, 'error');
    try {
      db.prepare("UPDATE tournaments SET status='registering', enabled=1 WHERE id=?").run(id);
    } finally { db.close(); }
    const reopened = await join();
    const response = await reopened.next(m => ['error', 'tournament_cancelled'].includes(m.type));
    assert.equal(response.type, 'error', 'a new run must not inherit the retired table notice');
  } finally {
    for (const socket of sockets) await socket.close();
    await srv.stop();
  }
});
