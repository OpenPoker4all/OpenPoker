import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from './test-helpers.js';

test('SuperAdmin-created Spins charge and cancel insurance exactly at both configured Play Money stakes', { timeout: 60000 }, async () => {
  const server = await startServer();
  const sockets = [];
  try {
    const admin = await server.login('admin', 'admin123');
    for (const stake of [5000, 10000]) {
      const tableId = `admin-insurance-${stake}`;
      const created = await server.post('/api/admin/tables', { token: admin, body: {
        id: tableId, name: `Insurance ${stake}`, game: 'spingold', category: 'Spin',
        sb: 10, bb: 20, min_buyin: stake, max_buyin: stake, seats: 3, enabled: true,
      } });
      assert.equal(created.status, 200, JSON.stringify(created.data));
      // Keep the admin-created configuration, but isolate this cancellation fixture from
      // public-table bot filling before any live table instance is constructed.
      const fixtureDb = new DatabaseSync(path.join(server.dataDir, 'ggpoker.db'));
      fixtureDb.exec('PRAGMA busy_timeout = 5000');
      fixtureDb.prepare('UPDATE tables SET private=1, play_money=1 WHERE id=?').run(tableId);
      fixtureDb.close();
      const reg = await server.post('/api/auth/register', { body: {
        login: `ins${stake}`, nick: `Ins${stake}`, password: 'secret123',
      } });
      assert.equal(reg.status, 200, JSON.stringify(reg.data));
      const { token, user } = reg.data;
      const walletDb = new DatabaseSync(path.join(server.dataDir, 'ggpoker.db'));
      walletDb.exec('PRAGMA busy_timeout = 5000');
      walletDb.prepare('UPDATE users SET play_chips=? WHERE id=?').run(123456, user.id);
      walletDb.close();
      const socket = server.socket(token); sockets.push(socket); await socket.opened;
      const before = await server.balance(token);
      socket.send({ type: 'join_table', tableId, buyin: stake, spinInsurance: true });
      const joined = await socket.next((m) => m.type === 'joined' || m.type === 'error');
      assert.equal(joined.type, 'joined', JSON.stringify(joined));
      assert.equal(await server.balance(token), before - 2 * stake, 'entry and premium debit one stake each');
      socket.send({ type: 'leave_table', tableId });
      for (let i = 0; i < 20 && await server.balance(token) !== before; i += 1) await sleep(25);
      assert.equal(await server.balance(token), before, 'pre-draw cancellation returns stack and premium');
      const db = new DatabaseSync(path.join(server.dataDir, 'ggpoker.db'));
      db.exec('PRAGMA busy_timeout = 5000');
      const rows = db.prepare("SELECT kind, currency, amount, reference, balance_after FROM transactions WHERE user_id=? ORDER BY id").all(user.id);
      const wallets = db.prepare('SELECT balance,play_chips FROM users WHERE id=?').get(user.id);
      const organizerAccounts = db.prepare('SELECT count(*) n FROM organizer_chip_accounts').get().n;
      db.close();
      assert.deepEqual(rows.slice(-4).map(({ kind, amount }) => ({ kind, amount })), [
        { kind: 'buyin', amount: -stake },
        { kind: 'insurance_premium', amount: -stake },
        { kind: 'insurance_refund', amount: stake },
        { kind: 'cashout', amount: stake },
      ]);
      assert.deepEqual(rows.slice(-4).map((row) => row.balance_after),
        [before - stake, before - 2 * stake, before - stake, before]);
      assert.ok(rows.slice(-4).every((row) => row.currency === 'USD'), 'legacy Play Money ledger remains internally USD');
      assert.deepEqual({ ...wallets }, { balance: before, play_chips: 123456 }, 'format PLAY wallet is untouched');
      assert.equal(organizerAccounts, 0, 'organizer Cash Chip wallets are untouched');
      assert.equal(new Set(rows.slice(-4).map((row) => row.reference)).size, 4, 'each accounting leg is unique');
    }
  } finally {
    await Promise.all(sockets.map((socket) => socket.close()));
    await server.stop();
  }
});
