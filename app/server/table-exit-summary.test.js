// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { tableExitSummary } from './table-exit-summary.js';
import { seatHumans, startServer } from './test-helpers.js';

test('settled sessions include top-ups, pending refunds and chips already removed', () => {
  const entry = { kind: 'buyin', amount: -1000 };
  assert.deepEqual(tableExitSummary([entry, { kind: 'rebuy', amount: -400 }, { kind: 'chips_refund', amount: 50 },
    { kind: 'remove_chips', amount: 200 }, { kind: 'cashout', amount: 1250 }], 9800),
    { buyIn: 1400, returned: 1500, net: 100, wallet: 9800, postedBlinds: 0 });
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
  assert.ok(Number.isSafeInteger(receipt.postedBlinds));
  assert.equal(receipt.buyIn, table.min_buyin);
  assert.equal(receipt.net, receipt.returned - receipt.buyIn);
  assert.equal(receipt.wallet, (await srv.get('/api/me', { token })).data.user.balance);
  assert.equal(await leave(), null);
});

test('blind totals include actual short posts, exclude calls and reset on a new seat', async () => {
  const { PokerTable } = await import('./table.js');
  const table = new PokerTable({ id: 'b', name: 'b', game: 'holdem', seats: 3, sb: 5, bb: 10, min_buyin: 1, max_buyin: 100 });
  table.sit({ id: 1, nick: 'one' }, 0, 22);
  const seat = table.seatOf(1);
  table.postBlind(seat, 5, 'SB');
  table.commit(seat.player, 4);
  table.postBlind(seat, 10, 'BB');
  table.postBlind(seat, 10, 'Post Blind(s)');
  assert.equal(seat.player.postedBlinds, 18);
  const rows = [{ kind: 'buyin', amount: -22 }, { kind: 'session_close', amount: 0 }];
  assert.deepEqual(tableExitSummary(rows, 50, seat.player.postedBlinds),
    { buyIn: 22, returned: 0, net: -22, wallet: 50, postedBlinds: 18 });
  table.stand(1);
  table.sit({ id: 1, nick: 'one' }, 0, 22);
  assert.equal(table.seatOf(1).player.postedBlinds, 0);
});

test('a mid-hand exit shows the posted blind on the receipt and saves a private hand for both players', async t => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const admin = await srv.login('admin', 'admin123');
  const tableId = 'receipt-heads-up';
  const created = await srv.post('/api/admin/tables', { token: admin,
    body: { id: tableId, name: 'Receipt Heads-Up', game: 'holdem', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 4000, seats: 2, sort: 0 } });
  assert.equal(created.status, 200);
  const tokens = [admin, (await srv.post('/api/auth/guest', { body: {} })).data.token];
  const sockets = tokens.map(token => srv.socket(token));
  await Promise.all(sockets.map(socket => socket.opened));
  await seatHumans(sockets, tableId, 2000);
  const { state } = await sockets[0].next(m => m.type === 'state' && m.state.bbSeat >= 0 && m.state.street === 'preflop');
  const bb = state.bbSeat;
  sockets[bb].send({ type: 'leave_table', tableId, acknowledge: true });
  const { exitSummary } = await sockets[bb].nextType('table_left');
  assert.equal(exitSummary.postedBlinds, 100);
  assert.equal(exitSummary.returned, 1900);
  assert.equal(exitSummary.net, -100);
  for (const [i, token] of tokens.entries()) {
    const hand = (await srv.get('/api/hands', { token })).data.hands.find(h => h.tableId === tableId);
    assert.ok(hand);
    const leaver = hand.players.find(p => p.seat === bb);
    assert.equal(leaver.cards.length, i === bb ? 2 : 0);
    assert.equal(leaver.folded, true);
    assert.equal(leaver.totalBet, 100);
  }
  await Promise.all(sockets.map(socket => socket.close()));
});
