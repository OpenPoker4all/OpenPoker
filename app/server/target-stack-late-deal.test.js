import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';
import { TournamentRoom } from './tournament-room.js';

test('a target-stack entrant seated during a nonterminal hand is dealt the next legal hand', () => {
  const tables = new Map(), saved = [];
  let closed = 0, room;
  room = new TournamentRoom({
    id: 'late-target', seats: 6,
    tournament: { mode: 'SATELLITE', targetStack: 1800, prizePool: 0 },
    ops: {
      table: id => tables.get(id),
      createTable: ({ tableId, tournament }) => {
        const table = new PokerTable({ id: tableId, name: 'Target', game: 'holdem',
          seats: 6, sb: 50, bb: 100, min_buyin: 1000, max_buyin: 1000, tournament }, {
          onEvent: () => {}, onHandSave: hand => saved.push(hand),
          onTournamentBust: (table, player) => room.onBust(table.cfg.id, player),
          onFlightSettled: () => room.onFlightSettled(),
        });
        table.showdownDelay = 0;
        tables.set(tableId, table);
        return table;
      },
      broadcast: () => {}, notifyPlayer: () => {}, evictBot: () => false,
      persistBust: () => assert.fail('Nobody busts in the opening folded hand'),
      persistWinner: () => assert.fail('A nonterminal satellite has no winner'),
      closeTargetSatellite: () => { closed++; }, closeTable: id => tables.delete(id),
    },
  });
  room.seatRegistrants([1, 2, 3].map(id => ({ id, nick: `Entrant ${id}` })), { stack: 1000 });
  const table = [...tables.values()][0];
  assert.ok(table.handInProgress());
  const openingHand = table.handNo;
  assert.equal(table.occupiedSeats().filter(s => s.player.inHand).length, 3);

  const admitted = room.seat({ id: 7, nick: 'Late entrant' }, { stack: 1000 });
  assert.equal(admitted.ok, true);
  assert.equal(admitted.tableId, table.cfg.id);
  const entrant = table.seatOf(7).player;
  assert.equal(entrant.inHand, false, 'Admission cannot change the frozen current hand');
  assert.equal(entrant.stack, 1000);
  while (table.handInProgress()) assert.equal(table.act(table.actor, 'fold').ok, true);
  assert.equal(saved.length, 1);
  assert.equal(room.checkWinner(), null);
  assert.equal(closed, 0);

  table.tick(Math.max(Date.now(), table.nextHandAt) + 1);
  assert.equal(table.handNo, openingHand + 1);
  assert.equal(entrant.inHand, true, 'An eligible entrant participates in the next deal');
  assert.equal(entrant.cards.length, 2);
  assert.equal(table.occupiedSeats().filter(s => s.player.inHand).length, 4);
  assert.equal(table.occupiedSeats().reduce((sum, s) => sum + s.player.stack + s.player.totalBet, 0), 4000);
  assert.equal(room.winner, null);
  assert.equal(closed, 0);
});
