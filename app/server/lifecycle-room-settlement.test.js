// Forensic audit, live DB (2026-12):
// - BUG 1: showcase rooms stayed 'running' for days at level 100 with flights [{ players: [] }]
//   and resaved tourney_state every few seconds. checkWinner only ended a room with exactly one
//   player alive, so a room that lost every seat could never end.
// - BUG 6: play-rotation-997982 (Flip & Go, 1,200 PLAY) paid 6th-3rd, restarted during the
//   heads-up final hand and crowned 1st, but 2nd was never ranked or paid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentRoom } from './tournament-room.js';
import { payoutFor } from './tournament.js';

class FakeTable {
  constructor(id, seats = 6) {
    this.cfg = { id, seats };
    this.players = [];
    this.handNo = 0;
    this.inHand = false;
    this.nextHandAt = 0;
    this.button = 0;
    this.handStartStack = {};
    this.hooks = {};
    this.tournament = {};
  }
  occupiedSeats() { return this.players.map((player, index) => ({ index, player })); }
  humans() { return this.players.filter((p) => !p.isBot); }
  seatOf(id) {
    const index = this.players.findIndex((p) => p.id === id);
    return index >= 0 ? { index, player: this.players[index] } : null;
  }
  sit(player, seat, stack) {
    if (this.seatOf(player.id)) return { ok: false, error: 'already seated' };
    this.players.push({ ...player, stack: stack ?? 1000, inHand: false, sittingOut: false });
    return { ok: true, seat: this.players.length - 1 };
  }
  stand(id) {
    const index = this.players.findIndex((p) => p.id === id);
    if (index < 0) return { ok: false };
    const [player] = this.players.splice(index, 1);
    return { ok: true, stack: player.stack };
  }
  handInProgress() { return this.inHand; }
  maybeStart() {}
  emit() {}
}

function harness({ mode = 'STANDARD', prizePool = 1200, withAbandon = true } = {}) {
  const tables = new Map();
  const calls = { busts: [], winners: [], closed: [], abandoned: [], order: [] };
  const ops = {
    table: (id) => tables.get(id) || null,
    createTable: ({ tableId, seats }) => {
      const table = new FakeTable(tableId, seats);
      tables.set(tableId, table);
      return table;
    },
    closeTable: (id) => { tables.delete(id); calls.closed.push(id); },
    broadcast: () => {},
    notifyPlayer: () => {},
    evictBot: () => false,
    persistBust: (record) => { calls.busts.push(record); calls.order.push(`bust:${record.playerId}`); },
    persistWinner: (record) => { calls.winners.push(record); calls.order.push(`win:${record.playerId}`); },
    ...(withAbandon ? { closeAbandoned: (info) => calls.abandoned.push(info) } : {}),
  };
  const room = new TournamentRoom({ id: 't1', seats: 6, maxTables: 4, tournament: { prizePool, mode }, ops });
  return { room, tables, calls };
}

const finishes = (places) => places.map((place) => ({
  id: `p${place}`, nick: `P${place}`, place, payout: 0, tableId: 'tourney-t1',
}));

// The zombie shape from the live DB: running, level 100, one flight with no players.
const zombieSnapshot = (finished) => ({
  version: 1, level: 100, savedAt: Date.now(), finished,
  flights: [{ id: 'tourney-t1', index: 1, handNo: 812, button: 0, players: [] }],
});

test('BUG 1: a restored room with no player left closes without crowning a busted player', () => {
  const { room, calls } = harness();
  const finished = finishes([6, 5, 4, 3, 2]).map((f) => ({ ...f, payout: f.place <= 3 ? 100 : 0 }));
  assert.equal(room.restore(zombieSnapshot(finished)), true);

  room.sweep();

  assert.ok(room.winner?.abandoned, 'the zombie room ends');
  assert.equal(calls.winners.length, 0, 'nobody who already busted is paid 1st');
  assert.deepEqual(calls.abandoned, [{ tournamentId: 't1' }]);
  assert.equal(calls.busts.length, 0, 'no finish is recorded again');
  assert.deepEqual(room.flights, [], 'the empty flight is closed');
});

test('BUG 1: settling an empty field is idempotent across sweeps', () => {
  const { room, calls } = harness();
  room.restore(zombieSnapshot(finishes([4, 3, 2])));
  room.sweep();
  room.sweep();
  assert.equal(room.checkWinner(), room.winner);
  assert.equal(calls.abandoned.length, 1, 'the room is closed once');
  assert.equal(calls.winners.length, 0);
});

test('BUG 1: an empty field with no finish on record closes without a champion', () => {
  const { room, calls } = harness();
  room.restore(zombieSnapshot([]));
  room.sweep();
  assert.ok(room.winner?.abandoned, 'the room is closed');
  assert.equal(room.winner.prize, 0);
  assert.deepEqual(calls.abandoned, [{ tournamentId: 't1' }]);
  assert.equal(calls.winners.length, 0);
  room.sweep();
  assert.equal(calls.abandoned.length, 1, 'closed once');
});

test('BUG 1: a room whose live tables are gone (a shutdown) is not closed', () => {
  const { room, tables, calls } = harness();
  room.restore(zombieSnapshot(finishes([4, 3, 2])));
  tables.clear(); // shutdown drops the live tables so the snapshot can restore them

  room.sweep();
  room.checkWinner();

  assert.equal(room.winner, null);
  assert.equal(calls.abandoned.length, 0, 'nothing is closed or deleted');
});

test('BUG 1: a lost field that still owes players is held once, not closed', () => {
  const { room, calls } = harness();
  let asked = 0;
  room.ops.closeAbandoned = () => { asked += 1; return false; }; // players still owed: held for reconcile
  room.restore(zombieSnapshot(finishes([4, 3, 2])));

  room.sweep();
  room.sweep();

  assert.equal(room.winner, null, 'the room is not ended');
  assert.equal(asked, 1, 'asked once, not every sweep');
  assert.equal(calls.winners.length, 0);
});

test('BUG 1: a room that never dealt a hand and has nobody seated is not closed', () => {
  const { room, calls } = harness();
  room.restore({ version: 1, level: 1, finished: [], flights: [{ id: 'tourney-t1', index: 1, players: [] }] });
  room.sweep();
  assert.equal(room.winner, null);
  assert.equal(calls.abandoned.length, 0);
});

test('BUG 1: an empty-field close failure leaves the room open to retry', () => {
  const { room } = harness({ withAbandon: true });
  room.ops.closeAbandoned = () => { throw new Error('db busy'); };
  room.restore(zombieSnapshot([]));
  assert.throws(() => room.checkWinner(), /db busy/);
  assert.equal(room.winner, null);
});

test('BUG 6: crowning ranks and pays a 0-stack runner-up left in its seat first', () => {
  const { room, calls } = harness();
  room.tournament.goAwards = [345, 285, 200, 150, 120, 100];
  const finished = finishes([6, 5, 4, 3]).map((f) => ({ ...f, payout: room.tournament.goAwards[f.place - 1] }));
  room.restore({
    version: 1, level: 9, savedAt: Date.now(), finished, goAwards: [345, 285, 200, 150, 120, 100],
    flights: [{ id: 'tourney-t1', index: 1, handNo: 77, button: 0, handStartStack: { champ: 3000, u90: 3000 },
      players: [
        { id: 'champ', nick: 'Champ', seat: 0, stack: 6000 },
        { id: 'u90', nick: 'User90', seat: 1, stack: 0 },
      ] }],
  });

  // Any crown path (loneFinalist, onLeave, checkWinner with a skipped seat) must reconcile.
  room.crown({ id: 'champ', nick: 'Champ', tableId: 'tourney-t1' });

  assert.deepEqual(calls.order, ['bust:u90', 'win:champ'], 'the runner-up is paid before the champion');
  assert.equal(calls.busts[0].place, 2);
  assert.equal(calls.busts[0].payout, 285);
  assert.equal(calls.winners[0].prize, 345);
  assert.equal(room.finished.find((f) => f.id === 'u90').place, 2);
  const paidOut = room.finished.reduce((sum, f) => sum + Number(f.payout), 0) + calls.winners[0].prize;
  assert.equal(paidOut, 1200, 'the whole 1,200 pool is paid, no more and no less');
});

test('BUG 6: a runner-up whose rebuy hook hid the seat is still paid when checkWinner crowns', () => {
  const { room, tables, calls } = harness();
  room.restore({
    version: 1, level: 9, savedAt: Date.now(), finished: finishes([6, 5, 4, 3]), goAwards: [345, 285, 200, 150, 120, 100],
    flights: [{ id: 'tourney-t1', index: 1, handNo: 77, button: 0,
      players: [{ id: 'champ', nick: 'Champ', seat: 0, stack: 6000 }, { id: 'u90', nick: 'User90', seat: 1, stack: 0 }] }],
  });
  const table = tables.get('tourney-t1');
  table.nextHandAt = 0;
  table.hooks.mayRebuy = () => true; // pendingBusts skips the seat; alive is just the champion

  room.checkWinner();

  assert.equal(room.winner.id, 'champ');
  assert.deepEqual(calls.busts.map((b) => [b.playerId, b.place, b.payout]), [['u90', 2, 285]]);
  room.crown({ id: 'champ', nick: 'Champ', tableId: 'tourney-t1' });
  room.onBust('tourney-t1', { id: 'u90', nick: 'User90' });
  assert.equal(calls.busts.length, 1, 'never paid twice');
  assert.equal(calls.winners.length, 1, 'never crowned twice');
});

test('BUG 6: a Go qualifier whose seat was lost in the restart is paid the open place', () => {
  const { room, calls } = harness({ mode: 'FLIP' });
  room.restore({
    version: 1, level: 9, savedAt: Date.now(), goPlaces: 6, goAwards: [345, 285, 200, 150, 120, 100],
    flipBank: [{ id: 'champ', nick: 'Champ', stack: 2000 }, { id: 'u90', nick: 'User90', stack: 2000 },
      ...[3, 4, 5, 6].map((n) => ({ id: `p${n}`, nick: `P${n}`, stack: 2000 }))],
    finished: finishes([6, 5, 4, 3]).map((f) => ({ ...f, payout: [345, 285, 200, 150, 120, 100][f.place - 1] })),
    flights: [{ id: 'tourney-t1', index: 1, handNo: 77, button: 0, players: [{ id: 'champ', nick: 'Champ', seat: 0, stack: 12000 }] }],
  });

  room.sweep();

  assert.equal(room.winner.id, 'champ');
  assert.deepEqual(calls.busts.map((b) => [b.playerId, b.place, b.payout]), [['u90', 2, 285]]);
  assert.deepEqual(calls.order, ['bust:u90', 'win:champ']);
  assert.equal(calls.winners[0].prize, 345);
});

test('BUG 6: a complete field is crowned exactly as before', () => {
  const { room, calls } = harness();
  room.restore({
    version: 1, level: 9, savedAt: Date.now(), finished: finishes([3, 2]), goAwards: [600, 400, 200],
    flights: [{ id: 'tourney-t1', index: 1, handNo: 30, button: 0, players: [{ id: 'champ', nick: 'Champ', seat: 0, stack: 9000 }] }],
  });
  room.sweep();
  assert.equal(room.winner.id, 'champ');
  assert.equal(calls.busts.length, 0);
  assert.equal(calls.winners[0].prize, 600);
});
