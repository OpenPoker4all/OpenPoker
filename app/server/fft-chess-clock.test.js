// Featured final table chess clock (GGPoker's "Game Clock"): each finalist holds one time budget
// for the whole final table. It runs from the start of each of their turns, is capped at 30 seconds
// before the flop, replaces Time Bank Cards, and leaves the normal action time once it is spent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable, CHESS_PREFLOP_MAX_MS } from './table.js';
import { TournamentRoom } from './tournament-room.js';
import { TB_CARD_SECONDS, TB_START_CARDS } from './timeBankCards.js';
import { chessClockLeftMs, clockLabel } from '../src/game/turnClock.ts';

const C = (s) => ({ r: s[0], s: s[1], v: '23456789TJQKA'.indexOf(s[0]) + 2 });
const CLOCK_MS = 60_000;
const START = 1_000_000;

function player(id, nick, bet, cards) {
  return {
    id, nick, avatar: '', stack: 1000, isBot: false, sittingOut: false, disconnected: false,
    inHand: true, folded: false, allIn: false, bet, totalBet: bet, cards, acted: true,
    reveal: false, lastAction: null, winAmount: 0, seat: 0, timeBank: 30, timeBankCards: 2,
    joinedAt: START, handsPlayed: 0, won: 0,
  };
}

/** Player 1 to act facing a 200 bet from player 2 (on the river unless told otherwise). */
function riverFacingBet(t, clockMs = CLOCK_MS, street = 'river', prepare = () => {}) {
  t.mock.timers.enable({ apis: ['Date'], now: START });
  const players = [player(1, 'A', 0, [C('As'), C('Kd')]), player(2, 'B', 200, [C('2c'), C('3d')])];
  const table = new PokerTable({ id: 'fft', name: 'FFT', game: 'holdem', sb: 50, bb: 100, seats: 2, min_buyin: 100, max_buyin: 100000 });
  players.forEach((p, i) => { p.seat = i; table.seats[i].player = p; });
  table.pot = 400;
  table.street = street;
  table.board = street === 'river' ? [C('7h'), C('8s'), C('9c'), C('Jd'), C('4s')] : [];
  table.handNo = 1;
  table.currentBet = 200;
  if (clockMs != null) players[0].chessClockMs = clockMs;
  prepare(players[0]);
  table.setActor(1);
  return { table, a: players[0] };
}

test('the Game Clock runs from the start of the turn and no Time Bank Card is spent', (t) => {
  const { table, a } = riverFacingBet(t);
  assert.equal(table.actionEndsAt, START + CLOCK_MS, 'the turn ends when the clock would run out');
  assert.deepEqual(table.snapshotFor(2).chessClock, { playerId: 1, startedAt: START }, 'everyone sees whose clock is running');

  t.mock.timers.setTime(START + 10_000);
  assert.equal(table.act(1, 'call').ok, true);
  assert.equal(a.chessClockMs, CLOCK_MS - 10_000, 'the time used comes off the clock');
  assert.equal(a.timeBankCards, 2);
  assert.equal(table.snapshotFor(2).chessClock, null);
});

test('before the flop a turn is capped at 30 seconds however much clock is left', (t) => {
  const { table, a } = riverFacingBet(t, CLOCK_MS, 'preflop');
  assert.equal(table.actionEndsAt, START + CHESS_PREFLOP_MAX_MS);
  t.mock.timers.setTime(START + CHESS_PREFLOP_MAX_MS + 1);
  table.tick();
  assert.equal(a.folded, true, 'the cap is the whole turn before the flop');
  assert.equal(a.chessClockMs, CLOCK_MS - CHESS_PREFLOP_MAX_MS);
});

test('a player who spends the whole clock still gets the normal action time', (t) => {
  const { table, a } = riverFacingBet(t);
  t.mock.timers.setTime(START + CLOCK_MS + 1);
  table.tick();
  assert.equal(a.folded, false);
  assert.equal(a.chessClockMs, 0);
  assert.equal(table.actionEndsAt, START + CLOCK_MS + table.actionTimeMs);
  assert.equal(table.snapshotFor(2).chessClock, null, 'no clock is running any more');

  t.mock.timers.setTime(START + CLOCK_MS + table.actionTimeMs + 1);
  table.tick();
  assert.equal(a.folded, true);
  assert.equal(a.timeBankCards, 2, 'cards are not a second reserve at this table');
});

test('with an empty clock every turn has the normal action time only', (t) => {
  const { table, a } = riverFacingBet(t, 0);
  assert.equal(table.actionEndsAt, START + table.actionTimeMs);
  t.mock.timers.setTime(START + table.actionTimeMs + 1);
  table.tick();
  assert.equal(a.folded, true, 'no extension and no card');
  assert.equal(a.timeBankCards, 2);
});

test('a finalist who is not at the table gets the normal action time and keeps their clock', (t) => {
  const { table, a } = riverFacingBet(t, CLOCK_MS, 'river', (p) => { p.disconnected = true; });
  assert.equal(table.actionEndsAt, START + table.actionTimeMs, 'an absent player cannot hold the table for a whole clock');
  t.mock.timers.setTime(START + table.actionTimeMs + 1);
  table.tick();
  assert.equal(a.folded, true);
  assert.equal(a.chessClockMs, CLOCK_MS, 'their clock is untouched for when they are back');
});

test('Time Bank Cards cannot be played while on the chess clock', (t) => {
  const { table, a } = riverFacingBet(t);
  assert.equal(table.useTimeBank(1).ok, false);
  assert.equal(a.timeBankCards, 2);
  const seen = table.snapshotFor(1);
  assert.ok(seen.timeBankUsed.includes(1), 'the card button is not offered');
  assert.equal(seen.players.find((p) => p.id === 1).chessClockMs, CLOCK_MS, 'the remaining clock is shown');
});

test('a table without a chess clock keeps the Time Bank Card rule', (t) => {
  const { table, a } = riverFacingBet(t, null);
  assert.equal(table.actionEndsAt, START + table.actionTimeMs);
  t.mock.timers.setTime(START + table.actionTimeMs + 1);
  table.tick();
  assert.equal(a.folded, false);
  assert.equal(a.timeBankCards, 1, 'one card is spent before a fold');
  assert.equal(table.snapshotFor(2).chessClock, null);
  assert.equal(Object.hasOwn(table.snapshotFor(2).players.find((p) => p.id === 1), 'chessClockMs'), false);
});

function featuredRoom(id, { sb = 50, bb = 100, structure = 'regular', level = 8 } = {}) {
  const tables = new Map();
  let room;
  const ops = {
    table: (tid) => tables.get(tid) || null,
    createTable: ({ tableId, index, tournament: desc, seats }) => {
      const table = new PokerTable({
        id: tableId, name: id, game: 'holdem', sb, bb, ante: 0, seats: seats || 6,
        min_buyin: 10_000, max_buyin: 10_000, tournament: desc, flightIndex: index, tournamentId: id,
      });
      table.hooks = { canStartHand: (tbl) => room.canStartHand(tbl), onTournamentBust: (tbl, info) => room.onBust(tbl.cfg.id, info) };
      tables.set(tableId, table);
      return table;
    },
    closeTable: (tid) => { tables.delete(tid); },
    evictBot: () => false, broadcast: () => {}, notifyPlayer: () => {}, persistBust: () => {}, persistWinner: () => {},
    persistSatelliteWinners: () => {}, onLateRegClosed: () => {}, onMysteryItmUnlocked: () => {}, onReleasePendingBounty: () => {},
    onSurvivalCutoff: () => {},
  };
  room = new TournamentRoom({
    id, seats: 6, ops,
    tournament: { ...(structure ? { ggStructure: structure } : {}), startingStack: 10_000, level, finalTableSeats: 9, featuredFinalTable: true,
      fftSeatPickEnabled: false, fftHandsPerLevel: 10, registrationClosesAt: Date.now() - 1000, baseSb: sb, baseBb: bb },
  });
  return room;
}

test('each finalist keeps what is left of their chess clock across a restart', () => {
  const room = featuredRoom('fft-clock');
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.sit({ id: 1, nick: 'P1' }, 0, 25_000);
  t2.sit({ id: 2, nick: 'P2' }, 0, 25_000);
  assert.equal(room.formFinalTable(), true);
  const final = room.ops.table(room.flights[0].id);
  const granted = final.seatOf(2).player.chessClockMs;
  assert.ok(granted >= room.tournament.fft.chessClockMs, 'at least the table part of the clock');
  assert.equal(final.seatOf(1).player.chessClockMs, granted, 'same stacks and time bank: the same clock');
  final.seatOf(1).player.chessClockMs = 12_345; // player 1 has used most of theirs

  const restored = featuredRoom('fft-clock');
  assert.equal(restored.restore(room.snapshot()), true);
  const again = restored.ops.table(restored.flights[0].id);
  assert.equal(again.seatOf(1).player.chessClockMs, 12_345);
  assert.equal(again.seatOf(2).player.chessClockMs, granted);
});

test('each finalist is given the table clock plus their own unused time bank', () => {
  // Deep blinds and no blind rollback, so the 15-minute ceiling is not what decides the clock.
  const room = featuredRoom('fft-budget', { sb: 5_000, bb: 10_000, structure: null, level: 1 });
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.sit({ id: 1, nick: 'P1' }, 0, 25_000);
  t2.sit({ id: 2, nick: 'P2', timeBankCards: 0 }, 0, 25_000);
  assert.equal(room.formFinalTable(), true);
  const final = room.ops.table(room.flights[0].id);
  const shared = room.tournament.fft.chessClockMs;
  assert.ok(shared > 60_000 && shared < 15 * 60_000, 'the table part comes from the average M');
  assert.equal(final.seatOf(2).player.chessClockMs, shared, 'no time bank left: the table clock only');
  assert.equal(final.seatOf(1).player.chessClockMs, shared + TB_START_CARDS * TB_CARD_SECONDS * 1000, 'three unused cards are added');
});

test('the table shows what is left of the clock, counting down only while it runs', () => {
  assert.equal(chessClockLeftMs({ clockMs: undefined, now: START }), null, 'no chess clock at this table');
  assert.equal(chessClockLeftMs({ clockMs: 90_000, now: START }), 90_000, 'not running: the stored value');
  assert.equal(chessClockLeftMs({ clockMs: 90_000, running: { startedAt: START - 20_000 }, now: START }), 70_000);
  assert.equal(chessClockLeftMs({ clockMs: 5_000, running: { startedAt: START - 20_000 }, now: START }), 0, 'never below zero');
  assert.equal(clockLabel(70_000), '1:10');
  assert.equal(clockLabel(900), '0:01', 'rounds up until nothing is left');
  assert.equal(clockLabel(0), '0:00');
});
