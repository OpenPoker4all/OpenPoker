import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';
import { TournamentRoom } from './tournament-room.js';
import { settleTargetStack } from './target-stack.js';

const TARGET = 1800;
const card = text => ({ r: text[0], s: text[1], v: '23456789TJQKA'.indexOf(text[0]) + 2 });

/**
 * A six-seat target-stack room on real tables. `hooks` and `ops` replace the defaults; with
 * `settleTargets` every saved hand takes the target stacks out, as the server does after saving it.
 */
function targetRoom({ hooks = {}, ops = {}, settleTargets = false } = {}) {
  const tables = new Map(), saved = [], closedOn = [];
  let room;
  room = new TournamentRoom({
    id: 'late-target', seats: 6,
    tournament: { mode: 'SATELLITE', targetStack: TARGET, prizePool: 0 },
    ops: {
      table: id => tables.get(id),
      createTable: ({ tableId, tournament }) => {
        const table = new PokerTable({ id: tableId, name: 'Target', game: 'holdem',
          seats: 6, sb: 50, bb: 100, min_buyin: 1000, max_buyin: 1000, tournament }, {
          onEvent: () => {},
          onHandSave: hand => {
            saved.push(hand);
            if (!settleTargets) return;
            for (const player of settleTargetStack(hand.players, TARGET).players) {
              const seat = table.seatOf(player.id);
              if (seat) seat.player.stack = player.stack;
            }
          },
          onTournamentBust: (table, player) => room.onBust(table.cfg.id, player),
          onFlightSettled: () => room.onFlightSettled(),
          ...hooks,
        });
        table.showdownDelay = 0;
        tables.set(tableId, table);
        return table;
      },
      broadcast: () => {}, notifyPlayer: () => {}, evictBot: () => false,
      persistBust: () => assert.fail('Nobody busts in the opening folded hand'),
      persistWinner: () => assert.fail('A nonterminal satellite has no winner'),
      closeTargetSatellite: (...args) => { closedOn.push(args); }, closeTable: id => tables.delete(id),
      ...ops,
    },
  });
  return { room, tables, saved, closedOn };
}

test('a target-stack entrant seated during a nonterminal hand is dealt the next legal hand', () => {
  const { room, tables, saved, closedOn } = targetRoom();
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
  assert.equal(closedOn.length, 0);

  table.tick(Math.max(Date.now(), table.nextHandAt) + 1);
  assert.equal(table.handNo, openingHand + 1);
  assert.equal(entrant.inHand, true, 'An eligible entrant participates in the next deal');
  assert.equal(entrant.cards.length, 2);
  assert.equal(table.occupiedSeats().filter(s => s.player.inHand).length, 4);
  assert.equal(table.occupiedSeats().reduce((sum, s) => sum + s.player.stack + s.player.totalBet, 0), 4000);
  assert.equal(room.winner, null);
  assert.equal(closedOn.length, 0);
});

test('a target-stack satellite that ends in the hand an entrant arrived during closes on that entrant by name', () => {
  // The server's own bust hook for this format: the room is not told, the saved hand settled it.
  const { room, tables, saved, closedOn } = targetRoom({ settleTargets: true, hooks: { onTournamentBust: () => {} } });
  room.seatRegistrants([1, 2, 3].map(id => ({ id, nick: `Entrant ${id}` })), { stack: 1000 });
  const table = [...tables.values()][0];
  assert.ok(table.handInProgress());

  const admitted = room.seat({ id: 7, nick: 'Late entrant' }, { stack: 1000 });
  assert.equal(admitted.ok, true);
  const entrant = table.seatOf(7).player;
  assert.equal(entrant.inHand, false);

  // Fixed cards: entrant 1 holds aces and the board helps nobody, so one player wins all three stacks.
  const holeCards = { 1: ['As', 'Ah'], 2: ['Kd', 'Qc'], 3: ['8h', '7c'] };
  for (const [id, cards] of Object.entries(holeCards)) table.seatOf(Number(id)).player.cards = cards.map(card);
  table.deck = ['3s', 'Jc', '9h', '5d', '2c'].map(card);
  while (table.handInProgress() && table.actor) assert.equal(table.act(table.actor, 'allin').ok, true);

  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].players.filter(p => p.inHand).map(p => p.id).sort(), [1, 2, 3]);
  table.tick(Math.max(Date.now(), table.nextHandAt) + 1);
  room.sweep();

  assert.deepEqual(table.occupiedSeats().map(s => [s.player.id, s.player.stack]), [[7, 1000]],
    'The winner left with a ticket and the losers bust: only the undealt entrant holds chips');
  assert.deepEqual(room.winner, { targetComplete: true, prize: 0 });
  assert.equal(closedOn.length, 1, 'The satellite closes once');
  const [remaining] = closedOn[0];
  assert.deepEqual(remaining?.map(player => player.id), [7], 'The close names the one entrant left, so the server can give an undealt entry back');
});
