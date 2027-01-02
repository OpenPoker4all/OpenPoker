// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { tableExitSummary } from './table-exit-summary.js';
import { startServer } from './test-helpers.js';

test('settled sessions include top-ups, pending refunds and chips already removed', () => {
  const entry = { kind: 'buyin', amount: -1000 };
  assert.deepEqual(tableExitSummary([entry, { kind: 'rebuy', amount: -400 }, { kind: 'chips_refund', amount: 50 },
    { kind: 'remove_chips', amount: 200 }, { kind: 'cashout', amount: 1250 }], 9800),
    { buyIn: 1400, returned: 1500, net: 100, wallet: 9800 });
  assert.equal(tableExitSummary([entry], 0), null);
  assert.equal(tableExitSummary([entry, { kind: 'session_close', amount: 0 }], 0).net, -1000);
});

test('the leaving socket gets its settled Play Money receipt only once', async t => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const token = await srv.login('admin', 'admin123');
  const { data } = await srv.get('/api/lobby', { token });
  const table = data.tables.find(row => row.game === 'holdem' && !row.chip_economy);
  const socket = srv.socket(token);
  await socket.opened;
  socket.send({ type: 'join_table', tableId: table.id, buyin: table.min_buyin });
  assert.notEqual((await socket.nextType('joined')).seat, null);
  const leave = async () => {
    socket.send({ type: 'leave_table', tableId: table.id, acknowledge: true });
    return (await socket.nextType('table_left')).exitSummary;
  };
  const receipt = await leave();
  assert.equal(receipt.buyIn, table.min_buyin);
  assert.equal(receipt.net, receipt.returned - receipt.buyIn);
  assert.equal(receipt.wallet, (await srv.get('/api/me', { token })).data.user.balance);
  assert.equal(await leave(), null);
});
