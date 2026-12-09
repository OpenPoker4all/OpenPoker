import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from './test-helpers.js';

const PRODUCTS = [
  { tableId: 'spingold-5000-1', key: 'native-5000', entryRaw: 500000 },
  { tableId: 'spingold-10000-1', key: 'native-10000', entryRaw: 1000000 },
];

function prepareNativeFixture(server, { tableId, key, entryRaw }) {
  const db = new DatabaseSync(path.join(server.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare(`UPDATE tables SET min_buyin=?, max_buyin=?, private=1, play_money=1,
    spin_product=? WHERE id=?`).run(entryRaw, entryRaw, key, tableId);
  db.close();
}

async function registerFunded(server, suffix) {
  const reg = await server.post('/api/auth/register', { body: {
    login: `native${suffix}`, nick: `Native${suffix}`, password: 'secret123',
  } });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  const db = new DatabaseSync(path.join(server.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare('UPDATE users SET balance=?, play_chips=? WHERE id=?').run(2000000, 123456, reg.data.user.id);
  db.close();
  return reg.data;
}

async function waitForBalance(server, token, expected) {
  for (let i = 0; i < 80; i += 1) {
    if (await server.balance(token) === expected) return;
    await sleep(25);
  }
  assert.equal(await server.balance(token), expected);
}

function accounting(server, userId) {
  const db = new DatabaseSync(path.join(server.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  const rows = db.prepare(`SELECT kind,currency,amount,reference,balance_after
    FROM transactions WHERE user_id=? AND kind!='welcome' ORDER BY id`).all(userId);
  const wallet = db.prepare('SELECT balance,play_chips FROM users WHERE id=?').get(userId);
  const organizerAccounts = db.prepare('SELECT count(*) n FROM organizer_chip_accounts').get().n;
  db.close();
  return { rows, wallet: { ...wallet }, organizerAccounts };
}

test('native Spin entry keeps raw wallet receipts separate from provisional table chips', { timeout: 60000 }, async () => {
  const server = await startServer({ env: { GGPOKER_DISCONNECT_GRACE_MS: '20' } });
  const sockets = [];
  try {
    const listed = await server.get('/api/tables');
    assert.equal(listed.status, 200, JSON.stringify(listed.data));
    const seededSpins = listed.data.tables.filter((table) => table.game === 'spingold');
    assert.deepEqual([...new Set(seededSpins.map((table) => table.min_buyin))].sort((a, b) => a - b), [5000, 10000]);
    assert.ok(seededSpins.every((table) => table.max_buyin === table.min_buyin && !Object.hasOwn(table, 'spin_product')),
      'incomplete native products are neither seeded nor advertised');
    for (const product of PRODUCTS) {
      const { tableId, entryRaw } = product;
      prepareNativeFixture(server, product);
      const stakeLabel = String(entryRaw / 100000);
      const leaveUser = await registerFunded(server, `${stakeLabel}leave`);
      const leaveSocket = server.socket(leaveUser.token); sockets.push(leaveSocket); await leaveSocket.opened;
      leaveSocket.send({ type: 'join_table', tableId, buyin: entryRaw, spinInsurance: true });
      const joined = await leaveSocket.next((m) => m.type === 'joined' || m.type === 'error');
      assert.equal(joined.type, 'joined', JSON.stringify(joined));
      const state = await leaveSocket.nextType('state');
      assert.equal(state.state.players.find((player) => player.id === leaveUser.user.id)?.stack, 1,
        'waiting seat uses only the explicit provisional marker');
      assert.equal(await server.balance(leaveUser.token), 2000000 - 2 * entryRaw, 'entry and premium debit raw wallet units');
      leaveSocket.send({ type: 'join_table', tableId, buyin: entryRaw, spinInsurance: true });
      assert.equal((await leaveSocket.next((m) => m.type === 'joined' || m.type === 'error')).type, 'joined');
      assert.equal(await server.balance(leaveUser.token), 2000000 - 2 * entryRaw, 'duplicate join cannot debit twice');
      leaveSocket.send({ type: 'leave_table', tableId });
      await waitForBalance(server, leaveUser.token, 2000000);
      leaveSocket.send({ type: 'leave_table', tableId });
      await sleep(50);
      const left = accounting(server, leaveUser.user.id);
      assert.deepEqual(left.rows.map(({ kind, currency, amount, balance_after }) => ({ kind, currency, amount, balance_after })), [
        { kind: 'buyin', currency: 'USD', amount: -entryRaw, balance_after: 2000000 - entryRaw },
        { kind: 'insurance_premium', currency: 'USD', amount: -entryRaw, balance_after: 2000000 - 2 * entryRaw },
        { kind: 'insurance_refund', currency: 'USD', amount: entryRaw, balance_after: 2000000 - entryRaw },
        { kind: 'cashout', currency: 'USD', amount: entryRaw, balance_after: 2000000 },
      ]);
      assert.equal(new Set(left.rows.map((row) => row.reference)).size, 4, 'duplicate leave adds no accounting leg');
      assert.deepEqual({ wallet: left.wallet, organizerAccounts: left.organizerAccounts }, {
        wallet: { balance: 2000000, play_chips: 123456 }, organizerAccounts: 0,
      });

      const disconnectUser = await registerFunded(server, `${stakeLabel}drop`);
      const disconnectSocket = server.socket(disconnectUser.token); await disconnectSocket.opened;
      disconnectSocket.send({ type: 'join_table', tableId, buyin: entryRaw });
      assert.equal((await disconnectSocket.next((m) => m.type === 'joined' || m.type === 'error')).type, 'joined');
      assert.equal(await server.balance(disconnectUser.token), 2000000 - entryRaw);
      await disconnectSocket.close();
      await waitForBalance(server, disconnectUser.token, 2000000);
      const disconnected = accounting(server, disconnectUser.user.id);
      assert.deepEqual(disconnected.rows.map(({ kind, amount, balance_after }) => ({ kind, amount, balance_after })), [
        { kind: 'buyin', amount: -entryRaw, balance_after: 2000000 - entryRaw },
        { kind: 'cashout', amount: entryRaw, balance_after: 2000000 },
      ]);
      assert.deepEqual(disconnected.wallet, { balance: 2000000, play_chips: 123456 });
      assert.equal(disconnected.organizerAccounts, 0);
    }
  } finally {
    await Promise.all(sockets.map((socket) => socket.close()));
    await server.stop();
  }
});
