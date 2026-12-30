// SPDX-License-Identifier: AGPL-3.0-only
// A cash table that closes in the middle of a hand (an update of the site, or an admin) has no winner.
// Everyone gets back what they put in: nobody is made to fold, and no chips vanish with the pot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';
import { openFixtureDb, startServer } from './test-helpers.js';

function dealt(cfg = {}) {
  const table = new PokerTable({ id: 'void', name: 'Void', game: 'holdem', sb: 50, bb: 100, seats: 4, min_buyin: 1000, max_buyin: 10000, ...cfg });
  table.holdStart = true;
  for (const id of [1, 2, 3, 4]) table.sit({ id, nick: `P${id}` }, id - 1, 5000 + id, `s${id}`);
  table.holdStart = false;
  table.startHand();
  assert.ok(table.handInProgress());
  return table;
}

test('a voided hand returns every bet, also to a player who left during it', () => {
  const table = dealt({ ante: 10 });
  const raiser = table.actor;
  assert.equal(table.act(raiser, 'raise', 600).ok, true);
  const left = table.stand(raiser);
  assert.ok(table.handInProgress());
  const owed = table.voidHand();
  assert.deepEqual(owed.map((o) => [o.id, o.sessionId, o.amount + left.stack]), [[raiser, `s${raiser}`, 5000 + raiser]]);
  for (const { player } of table.seats) if (player) assert.equal(player.stack, 5000 + player.id);
  assert.equal(table.handInProgress(), false);
  assert.equal(table.pot, 0);
  assert.deepEqual(table.voidHand(), [], 'a second call owes nothing');
  assert.equal(table.stand(table.seats.find((s) => s.player).player.id).ok, true);
});

test('a table between hands is left as it is', () => {
  const table = new PokerTable({ id: 'idle', name: 'Idle', game: 'holdem', sb: 50, bb: 100, seats: 2, min_buyin: 1000, max_buyin: 10000 });
  table.sit({ id: 1, nick: 'P1' }, 0, 3000);
  assert.deepEqual(table.voidHand(), []);
  assert.equal(table.seats[0].player.stack, 3000);
});

test('stopping the server in the middle of a hand gives every player their chips back once', { timeout: 60000 }, async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const players = [];
  let tableId;
  for (const login of ['cut_a', 'cut_b', 'cut_c']) {
    const { data } = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'disposable-cut-pass' } });
    tableId ||= (await srv.post('/api/tables/host', { token: data.token,
      body: { economy: 'play_money', name: 'Cut Off', game: 'holdem', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 4000, seats: 3 } })).data.id;
    const socket = srv.socket(data.token);
    await socket.opened;
    socket.send({ type: 'join_table', tableId, observe: true });
    await socket.nextType('joined');
    // Every seat is reserved before the first buy-in, so no bot finds one free.
    socket.send({ type: 'reserve_seat', tableId, seat: players.length });
    await socket.nextType('seat_reserved');
    players.push({ id: data.user.id, balance: data.user.balance, socket });
  }
  for (const [seat, { socket }] of players.entries()) {
    socket.send({ type: 'join_table', tableId, buyin: 2000, seat });
    assert.equal((await socket.nextType('joined')).seat, seat);
  }
  // One player raises, and nobody has answered yet.
  const { state } = await players[0].socket.next((m) => m.type === 'state' && m.state.street === 'preflop'
    && players.some((p) => p.id === m.state.actor), 15000);
  const actor = players.find((p) => p.id === state.actor);
  actor.socket.send({ type: 'action', tableId: tableId, action: 'raise', amount: 700, handNo: state.handNo, turnNo: state.turnNo });
  await players[0].socket.next((m) => m.type === 'state' && m.state.currentBet === 700, 5000);
  await srv.stop('SIGTERM');
  const db = openFixtureDb(srv.dataDir);
  try {
    for (const { id, balance } of players) {
      assert.equal(db.prepare('SELECT balance FROM users WHERE id=?').get(id).balance, balance);
      assert.equal(db.prepare("SELECT count(*) n FROM transactions WHERE user_id=? AND reference LIKE 'out:%'").get(id).n, 1);
    }
  } finally { db.close(); }
});
