import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';
import { TournamentRoom } from './tournament-room.js';
import { createMttDeal, respondMttDeal, voidMttDealOnFieldChange } from './mtt-deal.js';
import { parseStartStacks } from './gg-tournament-catalog.js';

function harness({ id = 'gg-test', seats = 6, tournament = {}, game = 'holdem' } = {}) {
  const tables = new Map();
  const events = { busts: [], winners: [], satWinners: [], lateRegClosed: [], mysteryUnlocked: [], pendingBounties: [], survival: [], moves: [] };
  const ops = {
    table: (tid) => tables.get(tid) || null,
    createTable: ({ tableId, index, tournament: desc, seats: s }) => {
      const t = new PokerTable({
        id: tableId, name: desc.name || id, game, sb: desc.baseSb || 50, bb: desc.baseBb || 100, ante: desc.baseAnte || 0,
        seats: s || seats, min_buyin: desc.startingStack || 10_000, max_buyin: desc.startingStack || 10_000,
        tournament: desc, flightIndex: index, tournamentId: id,
      });
      t.hooks = {
        canStartHand: (tbl) => room.canStartHand(tbl),
        onTournamentBust: (tbl, info) => room.onBust(tbl.cfg.id, info),
      };
      tables.set(tableId, t);
      return t;
    },
    closeTable: (tid) => { tables.delete(tid); },
    evictBot: () => false,
    broadcast: () => {},
    notifyPlayer: (pid, msg) => events.moves.push({ pid, msg }),
    persistBust: (row) => events.busts.push(row),
    persistWinner: (row) => events.winners.push(row),
    persistSatelliteWinners: (row) => events.satWinners.push(row),
    onLateRegClosed: (_r, info) => events.lateRegClosed.push(info),
    onMysteryItmUnlocked: () => events.mysteryUnlocked.push(true),
    onReleasePendingBounty: (_r, info) => events.pendingBounties.push(info),
    onSurvivalCutoff: (_r, info) => events.survival.push(info),
  };
  const room = new TournamentRoom({ id, seats, tournament, ops });
  return { room, tables, events };
}

test('G11: Big-Blind Ante posts single table ante from BB only, after BB blind', () => {
  const t = new PokerTable({
    id: 'bb-ante-1', name: 'BB Ante', game: 'holdem', sb: 100, bb: 200, ante: 200, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000,
    tournament: { ggStructure: 'regular', startingStack: 10_000, level: 2, anteMode: 'bb', baseSb: 60, baseBb: 120 },
  });
  t.holdStart = true;
  t.sit({ id: 1, nick: 'P1' }, 0, 10_000);
  t.sit({ id: 2, nick: 'P2' }, 1, 10_000);
  t.sit({ id: 3, nick: 'P3' }, 2, 10_000);
  t.holdStart = false;
  t.startHand();
  const bb = t.seats[t.bbSeat].player;
  const sb = t.seats[t.sbSeat].player;
  const utg = t.seats.find((s) => s.player && s.index !== t.bbSeat && s.index !== t.sbSeat).player;
  // Level 2 of regular 10k: sb=60, bb=120, ante=120 (BB ante only!)
  assert.equal(t.sb, 60);
  assert.equal(t.bb, 120);
  assert.equal(t.ante, 120);
  assert.equal(t.anteMode, 'bb');
  assert.equal(utg.stack, 10_000, 'non-BB player pays 0 ante');
  assert.equal(sb.stack, 10_000 - 60, 'SB pays only SB');
  assert.equal(bb.stack, 10_000 - 120 - 120, 'BB pays BB + single BB ante');
  assert.equal(t.pot, 120, 'BB ante goes dead into pot');
});

test('Flipout mode forces every player all-in on EVERY hand automatically', () => {
  const t = new PokerTable({
    id: 'flipout-1', name: 'Daily Flipout', game: 'holdem', sb: 50, bb: 100, seats: 6,
    min_buyin: 1000, max_buyin: 1000,
    tournament: { mode: 'FLIPOUT', baseSb: 50, baseBb: 100 },
  });
  t.holdStart = true;
  t.sit({ id: 1, nick: 'A' }, 0, 1000);
  t.sit({ id: 2, nick: 'B' }, 1, 1000);
  t.holdStart = false;
  t.startHand();
  assert.equal(t.street, 'ended', 'hand 1 runs straight to showdown');
  assert.equal(t.board.length, 5, 'full 5-card runout dealt');
  // Even if players still have chips for hand 2, hand 2 also flips all-in automatically
  t.seats[0].player.stack = 1000;
  t.seats[1].player.stack = 1000;
  t.startHand();
  assert.equal(t.handNo, 2);
  assert.equal(t.street, 'ended', 'hand 2 ALSO runs straight to showdown');
});

test('a fresh two-table event starting inside a break deals only when it ends', t => {
  const now = Date.UTC(2027, 0, 3, 4, 56);
  t.mock.timers.enable({ apis: ['Date'], now });
  const { room, tables } = harness({ seats: 2, tournament: {
    payoutCurve: 'gg', break_every_min: 60, break_len_min: 5, break_sync_min: 55,
    blindEvery: 8, baseSb: 50, baseBb: 100, startingStack: 10_000,
  } });
  room.startClock();
  const field = [1, 2, 3, 4].map(id => ({ id, nick: 'Player ' + id }));
  assert.deepEqual(room.seatRegistrants(field, { stack: 10_000 }).failed, []);
  assert.equal(tables.size, 2);
  for (const table of tables.values()) {
    assert.equal(table.handNo, 0);
    assert.deepEqual(table.occupiedSeats().map(s => s.player.stack), [10_000, 10_000]);
  }
  t.mock.timers.tick(4 * 60_000);
  room.syncLifecycle();
  for (const table of tables.values()) {
    table.maybeStart();
    assert.equal(table.handNo, 1);
  }
});

test('G13: a room restored during the synchronized break deals no hand until the break is over', (t) => {
  // The break is worked out by the lifecycle sync. A restored room seats its players before its
  // first sync, and the seats tried to deal: after a restart one hand was dealt inside the break.
  const duringBreak = Date.UTC(2026, 11, 1, 14, 56, 0);
  t.mock.timers.enable({ apis: ['Date'], now: duringBreak });
  const tournament = {
    payoutCurve: 'gg', break_every_min: 60, break_len_min: 5, break_sync_min: 55,
    blindEvery: 10, level: 1, levelStartedAt: duringBreak - 60_000,
    baseSb: 50, baseBb: 100, startingStack: 10_000,
  };
  const { room } = harness({ id: 'brk-restore', tournament: { ...tournament } });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 10_000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 10_000);
  room.syncLifecycle(duringBreak);
  const snap = room.snapshot();

  const { room: restored, tables } = harness({ id: 'brk-restore', tournament: { ...tournament } });
  assert.equal(restored.restore(snap, duringBreak), true);
  const table = tables.get(restored.flights[0].id);
  assert.equal(restored.canStartHand(table), false, 'the break holds the first hand of the restored room');
  table.tick(duringBreak + 10_000);
  assert.equal(table.handInProgress(), false, 'no hand is dealt while the break is on');
  assert.equal(table.handNo, 0);
});

test('G13: Synchronized break pauses dealing and pauses the blind clock', () => {
  const duringBreak = Date.UTC(2026, 11, 1, 14, 56, 0);
  const { room, tables } = harness({
    id: 'brk-1',
    tournament: {
      payoutCurve: 'gg', break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      blindEvery: 10, level: 1, levelStartedAt: duringBreak - 60_000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 10_000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 10_000);
  tbl.holdStart = false;
  room.syncLifecycle(duringBreak);
  assert.ok(room.tournament.activeBreak?.active);
  // canStartHand blocks while activeBreak.endAt > Date.now(); simulate live future break end
  room.tournament.activeBreak = { startAt: Date.now() - 10_000, endAt: Date.now() + 60_000, active: true };
  assert.equal(room.canStartHand(tbl), false, 'dealing paused during break');
  const beforeStart = room.tournament.levelStartedAt;
  tbl.tick(Date.now());
  tbl.tick(Date.now() + 5000);
  assert.ok(room.tournament.levelStartedAt > beforeStart, 'blind clock shifted forward while paused');
});

test('a legacy event with the same break settings does not take the synchronized break', () => {
  const duringBreak = Date.UTC(2026, 11, 1, 14, 56, 0);
  const { room } = harness({
    id: 'brk-legacy',
    tournament: { break_every_min: 60, break_len_min: 5, blindEvery: 10, level: 1, baseSb: 50, baseBb: 100, startingStack: 10_000 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 10_000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 10_000);
  room.syncLifecycle(duringBreak);
  assert.equal(room.tournament.activeBreak, undefined, 'its own start-relative clock is the only break schedule');
});

test('G14: Hand-for-hand synchronizes dealing on the bubble across two flights', () => {
  const { room } = harness({
    id: 'h4h-1',
    seats: 6,
    tournament: {
      payoutCurve: 'gg', prizePool: 10_000, entrants: 10, // 8-15 entrants => 3 paid places => bubble at 4 alive
      handForHandEnabled: true, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.sit({ id: 1, nick: 'A' }, 0, 10_000); t1.sit({ id: 2, nick: 'B' }, 1, 10_000);
  t2.sit({ id: 3, nick: 'C' }, 0, 10_000); t2.sit({ id: 4, nick: 'D' }, 1, 10_000);
  room.syncLifecycle();
  assert.equal(room.handForHand, true, '4 alive with 3 paid triggers hand-for-hand');
  assert.equal(room.tournament.handForHandReason, 'bubble');
  assert.equal(room.canStartHand(t1), true, 'flight 1 deals round 1');
  assert.equal(room.canStartHand(t1), false, 'flight 1 waits for flight 2 to deal round 1');
  assert.equal(room.canStartHand(t2), true, 'flight 2 deals round 1');
  t2.street = 'flop'; // flight 2 still in hand
  assert.equal(room.canStartHand(t1), false, 'flight 1 waits while flight 2 is mid-hand');
  t2.street = 'idle'; // both flights done
  assert.equal(room.canStartHand(t1), true, 'next synchronized round unlocks once both idle');
});

test('a bubble round still under way when the field reaches final-table size is played out', () => {
  // 40 entries pay 9 places, so the bubble is at 10 left and the 9-seat final table at 9.
  const { room } = harness({
    id: 'bubble-final', seats: 8,
    tournament: { payoutCurve: 'gg', prizePool: 50_000, entrants: 40, finalTableSeats: 9, startingStack: 10_000,
      baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 1000 },
  });
  assert.equal(room.payouts(40).filter((prize) => prize.amount > 0).length, 9, 'nine paid places');
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  for (let i = 0; i < 5; i += 1) t1.sit({ id: 10 + i, nick: `A${i}` }, i, 10_000);
  for (let i = 0; i < 5; i += 1) t2.sit({ id: 20 + i, nick: `B${i}` }, i, 10_000);
  t1.handNo = 12; t2.handNo = 12;

  // The bubble round: table 1 deals its hand and a player busts in it. Table 2 has not dealt
  // its hand of the round yet, and nine players now fit the final table.
  assert.equal(room.canDeal(t1.cfg.id), true, 'ten left: table 1 deals its hand of the round');
  const busted = t1.seatOf(14).player;
  busted.stack = 0;
  assert.equal(room.alivePlayers().length, 9);

  assert.equal(room.canStartHand(t1), false, 'table 1 has played its hand; the final table is due');
  assert.equal(room.canStartHand(t2), true, 'table 2 still owes the round its hand and may deal it');
  assert.equal(room.canDeal(t2.cfg.id), true);
  assert.equal(room.canStartHand(t2), false, 'and no further hand after that');

  // Table 2's hand passes without a bust; the round is over and the bust is ranked.
  const finish = room.onBust(t1.cfg.id, { id: busted.id, nick: busted.nick });
  t1.seats[4].player = null;
  assert.equal(finish.place, 10);
  room.sweep();
  assert.ok(room.finalTable, 'the final table forms');
  assert.equal(room.flights.length, 1);
  assert.equal(room.ops.table(room.flights[0].id).occupiedSeats().length, 9);
});

test('a featured final table event deals hand-for-hand one player before the final table', () => {
  const descriptor = {
    payoutCurve: 'gg', prizePool: 60_000, entrants: 60, // everyone left is long since in the money
    handForHandEnabled: true, fftSeatPickEnabled: false, registrationClosesAt: Date.now() - 1000,
    baseSb: 50, baseBb: 100, startingStack: 10_000,
  };
  const seatFour = (room) => {
    const t1 = room.ensureFlight(1);
    const t2 = room.ensureFlight(2);
    t1.holdStart = true; t2.holdStart = true;
    t1.sit({ id: 1, nick: 'A' }, 0, 10_000); t1.sit({ id: 2, nick: 'B' }, 1, 10_000);
    t2.sit({ id: 3, nick: 'C' }, 0, 10_000); t2.sit({ id: 4, nick: 'D' }, 1, 10_000);
    room.syncLifecycle();
    return [t1, t2];
  };

  const { room } = harness({ id: 'h4h-final', seats: 3, tournament: { ...descriptor, featuredFinalTable: true } });
  const [t1, t2] = seatFour(room);
  assert.equal(room.handForHand, true, 'four left and a three-seat final table');
  assert.equal(room.tournament.handForHandReason, 'final_table');
  assert.equal(room.canStartHand(t1), true, 'flight 1 deals its hand');
  assert.equal(room.canStartHand(t1), false, 'and waits for flight 2');
  assert.equal(room.canStartHand(t2), true);
  // The table's own deal gate runs the money-bubble check; it must not clear this status.
  room.canDeal(t1.cfg.id);
  assert.equal(room.tournament.handForHand, true, 'still hand-for-hand after the deal path ran');
  assert.equal(t1.snapshotFor(1).tournament.handForHandReason, 'final_table', 'and the players are told why');

  const { room: plain } = harness({ id: 'h4h-plain', seats: 3, tournament: descriptor });
  seatFour(plain);
  assert.equal(plain.handForHand, false, 'an event without a featured final table has no final-table bubble');
  assert.equal(plain.tournament.handForHandReason, null);
});

test('G10: Multi-seat satellite ends immediately when surviving players equal awarded seats', () => {
  const { room, events } = harness({
    id: 'sat-multi',
    tournament: {
      mode: 'SATELLITE', ticket: 'Main Event $1000', targetBuyin: 1000, prizePool: 3000, entrants: 10,
      satelliteAutoEnd: true, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.handNo = 5;
  tbl.sit({ id: 1, nick: 'A' }, 0, 12_000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 10_000);
  tbl.sit({ id: 3, nick: 'C' }, 2, 8_000);
  const w = room.checkWinner();
  assert.ok(w?.satelliteWinners, 'satellite auto-ended at 3 remaining for 3 seats');
  assert.equal(w.satelliteWinners.length, 3);
  assert.equal(events.satWinners.length, 1);
});

test('N-Stack reserve stacks auto-deploy when late registration closes + manual rebuy/addon', () => {
  const { room } = harness({
    id: 'nstack-1',
    tournament: {
      nStacks: 3, startingStack: 5000, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 5000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 5000);
  assert.equal(tbl.seatOf(1).player.reserveStacks, 2);
  // Manual deploy 1 stack
  const r = tbl.applyReserveStack(1, 5000, 1);
  assert.equal(r.ok, true);
  assert.equal(tbl.seatOf(1).player.stack, 10_000);
  assert.equal(tbl.seatOf(1).player.reserveStacks, 1);
  // Late reg already closed -> syncLifecycle auto-deploys remaining reserves!
  room.syncLifecycle();
  assert.equal(tbl.seatOf(1).player.stack, 15_000);
  assert.equal(tbl.seatOf(1).player.reserveStacks, 0);
  assert.equal(tbl.seatOf(2).player.stack, 15_000);
  assert.equal(tbl.seatOf(2).player.reserveStacks, 0);

  // Rebuy & Add-on methods
  assert.equal(tbl.applyTournamentRebuy(1, 5000).stack, 20_000);
  assert.equal(tbl.applyTournamentAddon(1, 10_000).stack, 30_000);
  assert.equal(tbl.applyTournamentAddon(1, 10_000).ok, false, 'add-on only once');
});

test('Shootout advances single-survivor table winners with reset stacks and level 1', () => {
  const { room } = harness({
    id: 'shootout-1',
    seats: 6,
    tournament: { mode: 'SHOOTOUT', startingStack: 10_000, level: 5, baseSb: 50, baseBb: 100 },
  });
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.sit({ id: 1, nick: 'Win1' }, 0, 45_000);
  t2.sit({ id: 2, nick: 'Win2' }, 0, 62_000);
  const res = room.sweep();
  assert.equal(res.shootoutAdvanced, true);
  assert.equal(room.tournament.shootoutRound, 2);
  assert.equal(room.tournament.level, 1);
  assert.equal(room.flights.length, 1);
  assert.equal(room.finalTable, true);
  // Both advancing players started Round 2 with 10,000 chips (and posted Level 1 50/100 blinds on deal)
  const finalTbl = room.ops.table(room.flights[0].id);
  const startStacks = finalTbl.occupiedSeats().map((s) => s.player.stack + s.player.bet);
  assert.deepEqual(startStacks, [10_000, 10_000]);
});

test('Shootout final table keeps the flight size when no larger final table is configured', () => {
  // The catalog shootout uses 6 seats per table and a 6-seat final, so the room has no
  // separate final-table size. The final flight must still be created with real seats.
  const { room } = harness({
    id: 'shootout-same-size',
    seats: 6,
    tournament: { mode: 'SHOOTOUT', startingStack: 10_000, finalTableSeats: 6, baseSb: 50, baseBb: 100 },
  });
  const requested = [];
  const create = room.ops.createTable;
  room.ops.createTable = (opts) => { requested.push(opts.seats); return create(opts); };
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.sit({ id: 1, nick: 'Win1' }, 0, 45_000);
  t2.sit({ id: 2, nick: 'Win2' }, 0, 62_000);
  assert.equal(room.sweep().shootoutAdvanced, true);
  assert.deepEqual(requested, [6, 6, 6]);
  const finalTbl = room.ops.table(room.flights[0].id);
  assert.deepEqual(finalTbl.occupiedSeats().map((s) => s.player.id).sort(), [1, 2]);
});

test('Shootout never closes the table of a winner it could not move', () => {
  const { room, tables } = harness({
    id: 'shootout-stranded',
    seats: 6,
    tournament: { mode: 'SHOOTOUT', startingStack: 10_000, baseSb: 50, baseBb: 100 },
  });
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.sit({ id: 1, nick: 'Win1' }, 0, 45_000);
  t2.sit({ id: 2, nick: 'Win2' }, 0, 62_000);
  room.movePlayer = () => null;
  room.sweep();
  const seated = [...tables.values()].flatMap((t) => t.occupiedSeats().map((s) => s.player)).sort((a, b) => a.id - b.id);
  assert.deepEqual(seated.map((p) => p.id), [1, 2], 'both winners are still seated somewhere');
  assert.deepEqual(seated.map((p) => p.stack), [45_000, 62_000], 'a winner who did not move keeps their chips');
  assert.equal(room.finalTable, false);
  assert.equal(room.tournament.shootoutRound, 1, 'the round is not counted until it forms');
  room.sweep();
  assert.equal(room.tournament.shootoutRound, 1, 'a retry does not count rounds either');
});

test('a featured final table forms at the flight size when the final table is no larger', () => {
  // Masters Freezeout: nine seats for both ordinary and final tables.
  const { room } = harness({
    id: 'fft-same-size',
    seats: 9,
    tournament: { payoutCurve: 'gg', featuredFinalTable: true, fftSeatPickEnabled: false, finalTableSeats: 9,
      startingStack: 20_000, baseSb: 50, baseBb: 100, level: 3, registrationClosesAt: Date.now() - 60_000 },
  });
  assert.equal(room.finalTableSeats, null, 'no larger final table is configured');
  assert.equal(room.finalFormationSeats(), 9);
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  [1, 2, 3, 4].forEach((id, i) => t1.sit({ id, nick: 'A' + id }, i, 30_000));
  [5, 6, 7].forEach((id, i) => t2.sit({ id, nick: 'B' + id }, i, 20_000));
  assert.equal(room.canStartHand(t1), false, 'no fresh hand once the field fits the final table');
  assert.equal(room.sweep().finalTable, true);
  assert.equal(room.finalTable, true);
  assert.equal(room.flights.length, 1);
  assert.equal(room.ops.table(room.flights[0].id).occupiedSeats().length, 7);
  assert.equal(room.tournament.fft?.active, true, 'the featured final table is active');
  assert.equal(room.tournament.levelEveryHands > 0, true, 'levels advance by hands at the featured final');
});

test('an event without a featured or larger final table has no formation step', () => {
  const { room } = harness({ id: 'plain', seats: 6, tournament: { finalTableSeats: 6, registrationClosesAt: Date.now() - 60_000 } });
  assert.equal(room.finalFormationSeats(), 0);
  const t1 = room.ensureFlight(1);
  t1.holdStart = true;
  t1.sit({ id: 1, nick: 'P1' }, 0, 10_000); t1.sit({ id: 2, nick: 'P2' }, 1, 10_000);
  assert.equal(room.canStartHand(t1), true);
});

test('a GG flight held by a room barrier deals again once the barrier lifts', () => {
  let open = false;
  const t = new PokerTable({
    id: 'gg-barrier', name: 'Barrier', game: 'holdem', sb: 50, bb: 100, ante: 0, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000,
    tournament: { payoutCurve: 'gg', startingStack: 10_000, level: 1, baseSb: 50, baseBb: 100 },
  });
  t.hooks = { canStartHand: () => open };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'P1' }, 0, 10_000);
  t.sit({ id: 2, nick: 'P2' }, 1, 10_000);
  t.holdStart = false;
  t.startHand();
  assert.equal(t.handInProgress(), false, 'the barrier holds the deal');
  t.tick(Date.now());
  assert.equal(t.handInProgress(), false, 'still held while the barrier stands');
  open = true;
  t.tick(Date.now());
  assert.equal(t.handInProgress(), true, 'the next tick deals without any other trigger');
});

test('a legacy flight is not polled against the room barrier', () => {
  let calls = 0;
  const t = new PokerTable({
    id: 'legacy-barrier', name: 'Legacy', game: 'holdem', sb: 50, bb: 100, ante: 0, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000, tournament: { startingStack: 10_000, level: 1, baseSb: 50, baseBb: 100 },
  });
  t.hooks = { canStartHand: () => { calls += 1; return false; } };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'P1' }, 0, 10_000);
  t.sit({ id: 2, nick: 'P2' }, 1, 10_000);
  t.holdStart = false;
  t.startHand();
  const after = calls;
  t.tick(Date.now()); t.tick(Date.now());
  assert.equal(calls, after, 'legacy events keep their own resume triggers');
});

test('G9: Funded Mystery Bounty unlocks at ITM and builds exact envelope pool', () => {
  const { room, events } = harness({
    id: 'myst-funded',
    tournament: {
      mode: 'MYSTERY', payoutCurve: 'gg', mysteryFunded: true, mysteryBountyPool: 6000,
      prizePool: 6000, entrants: 10, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  // 4 players left with 3 paid => NOT ITM yet
  for (let i = 1; i <= 4; i += 1) tbl.sit({ id: i, nick: `P${i}` }, i - 1, 10_000);
  room.syncLifecycle();
  assert.equal(room.tournament.mysteryItmUnlocked, undefined);
  // Drop to 3 players => ITM unlocked!
  tbl.stand(4);
  room.syncLifecycle();
  assert.equal(room.tournament.mysteryItmUnlocked, true);
  assert.equal(events.mysteryUnlocked.length, 1);
  assert.equal(room.tournament.mysteryPool.envelopes.reduce((a, b) => a + b, 0), 6000);
});

test('a knockout still awaiting its post-hand tick neither opens the mystery envelopes nor takes one', () => {
  const { room } = harness({
    id: 'myst-bubble',
    tournament: {
      mode: 'MYSTERY', payoutCurve: 'gg', mysteryFunded: true, mysteryBountyPool: 6000,
      prizePool: 6000, entrants: 10, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  for (let i = 1; i <= 4; i += 1) tbl.sit({ id: i, nick: `P${i}` }, i - 1, 10_000);
  // The bubble player has just lost everything; the seat is cleared on the table's next tick.
  tbl.seatOf(4).player.stack = 0;
  room.syncLifecycle();
  assert.equal(room.tournament.mysteryItmUnlocked, undefined, 'three live stacks but four unranked players');
  assert.equal(room.tournament.mysteryPool, undefined);
  tbl.stand(4);
  room.syncLifecycle();
  assert.equal(room.tournament.mysteryItmUnlocked, true);
  assert.equal(room.tournament.mysteryPool.envelopes.length, 2, 'one envelope per knockout left in the money');
  assert.equal(room.tournament.mysteryPool.envelopes.reduce((a, b) => a + b, 0), 6000);
});

test('a progressive-bounty field keeps balancing while one flight settles its hand', () => {
  const { room } = harness({
    id: 'pko-balance', seats: 8,
    tournament: { mode: 'BOUNTY', progressiveBounty: true, bounty: 500, baseSb: 50, baseBb: 100, startingStack: 10_000 },
  });
  const sizes = [7, 2, 6];
  const tables = sizes.map((n, i) => {
    const t = room.ensureFlight(i + 1);
    t.holdStart = true;
    for (let s = 0; s < n; s += 1) t.sit({ id: (i + 1) * 100 + s, nick: `T${i + 1}S${s}`, bounty: 500 }, s, 10_000);
    return t;
  });
  tables[2].nextHandAt = Date.now() + 5000; // this flight still owes its post-hand bounty tick
  room.sweep();
  assert.deepEqual(room.flights.map((f) => room.ops.table(f.id).occupiedSeats().length).sort(), [7, 8],
    'the short table is broken into the others');
});

test('a progressive-bounty flight that still owes its bounty tick is not broken or drained', () => {
  const { room } = harness({
    id: 'pko-settling', seats: 8,
    tournament: { mode: 'BOUNTY', progressiveBounty: true, bounty: 500, baseSb: 50, baseBb: 100, startingStack: 10_000 },
  });
  const t1 = room.ensureFlight(1); const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  for (let s = 0; s < 6; s += 1) t1.sit({ id: 100 + s, nick: `A${s}`, bounty: 500 }, s, 10_000);
  for (let s = 0; s < 2; s += 1) t2.sit({ id: 200 + s, nick: `B${s}`, bounty: 500 }, s, 10_000);
  t2.nextHandAt = Date.now() + 5000;
  assert.equal(room.owesBountyTick(t2), false, 'a hand without a knockout owes no bounty');
  t2.seatOf(201).player.stack = 0; // knocked out; the winner's carried bounty lands on the next tick
  assert.equal(room.owesBountyTick(t2), true);
  assert.equal(room.flightState().find((f) => f.index === 2).players.some((p) => p.movable), false,
    'nobody leaves the flight before the bounty is awarded');
  room.sweep();
  assert.equal(room.ops.table(room.flights.find((f) => f.index === 2)?.id)?.occupiedSeats().length, 2,
    'winners stay seated until their carried bounties are awarded');
});

/** A PKO that settles in the funded ledger (index.js tournamentDescriptor): half of a head is paid, half joins the winner's head there. */
const fundedPko = (settled, rules = {}) => ({ mode: 'BOUNTY', bounty: 50, baseSb: 50, baseBb: 100, startingStack: 10_000, ...rules,
  settleBounty: (victim, winners) => { settled.push([victim, winners.map((w) => w.id)]); return []; } });

test('a funded PKO flight that still owes its bounty tick is not broken or drained', () => {
  const { room } = harness({ id: 'funded-pko-settling', seats: 8, tournament: fundedPko([]) });
  const t1 = room.ensureFlight(1); const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  for (let s = 0; s < 6; s += 1) t1.sit({ id: 100 + s, nick: `A${s}` }, s, 10_000);
  for (let s = 0; s < 2; s += 1) t2.sit({ id: 200 + s, nick: `B${s}` }, s, 10_000);
  t2.nextHandAt = Date.now() + 5000;
  assert.equal(room.owesBountyTick(t2), false, 'a hand without a knockout owes no bounty');
  t2.seatOf(201).player.stack = 0; // knocked out; the ledger adds to the winner's head on the next tick
  assert.equal(room.owesBountyTick(t2), true);
  assert.equal(room.flightState().find((f) => f.index === 2).players.some((p) => p.movable), false,
    'nobody leaves the flight before the bounty is awarded');
  room.sweep();
  assert.equal(room.ops.table(room.flights.find((f) => f.index === 2)?.id)?.occupiedSeats().length, 2,
    'the winner stays seated until the ledger has added the knockout to their head');
});

test('a funded PKO winner is still at the table when an award delayed by a rebuy offer is written', () => {
  const settled = [];
  const { room } = harness({ id: 'funded-pko-rebuy', seats: 6, tournament: fundedPko(settled, { rebuy_max: 1, rebuy_until_level: 6 }) });
  const t1 = room.ensureFlight(1); const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  for (let s = 0; s < 6; s += 1) t1.sit({ id: 100 + s, nick: `A${s}` }, s, 10_000);
  for (let s = 0; s < 3; s += 1) t2.sit({ id: 200 + s, nick: `B${s}` }, s, 10_000);
  // A hand at the larger table is over: 101 lost everything to 105 and may still rebuy. With five
  // stacks against three the room balances one player away from this table (105, as it happens).
  t1.seatOf(105).player.stack = 20_000;
  t1.seatOf(101).player.stack = 0;
  t1.seatOf(101).player.totalBet = 10_000;
  t1.bountyPots = [{ eligible: [101, 105], winners: [{ id: 105, nick: 'A5', invested: 10_000, amount: 20_000 }] }];
  t1.hooks.mayRebuy = (_table, player) => player.id === 101;
  const postHand = Date.now();
  t1.nextHandAt = postHand;
  t1.tick(postHand);
  assert.deepEqual(settled, [], 'the award waits for the rebuy offer');
  assert.ok(t1.nextHandAt >= postHand + 30_000, 'the offer holds the table for its whole window');
  assert.deepEqual(room.sweep().moves, [], 'the winner is not balanced away during the offer');
  assert.equal(t1.seatOf(105)?.player.id, 105);
  t1.tick(t1.nextHandAt);
  assert.deepEqual(settled, [[101, [105]]]);
  assert.equal(room.owesBountyTick(t1), false, 'the flight is released once the award is written');
});

test('N-Stack: a lost stack is replaced by the next reserve and the player is never ranked out', () => {
  const { room, events } = harness({
    id: 'nstack-bust', seats: 6,
    tournament: { payoutCurve: 'gg', nStacks: 3, startingStack: 10_000, baseSb: 50, baseBb: 100,
      registrationClosesAt: Date.now() + 3_600_000 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Winner' }, 0, 10_000);
  tbl.sit({ id: 2, nick: 'Loser' }, 1, 10_000);
  const loser = tbl.seatOf(2).player;
  assert.equal(loser.reserveStacks, 2);
  // The first hand is over and the loser has nothing on the table.
  loser.stack = 0; tbl.seatOf(1).player.stack = 20_000;
  assert.deepEqual(room.pendingBusts(), [], 'a paid reserve is chips behind, not a bust');
  assert.equal(room.alivePlayers().length, 2);
  tbl.street = 'ended'; tbl.nextHandAt = Date.now() - 1;
  tbl.tick(Date.now());
  assert.equal(tbl.seatOf(2)?.player.reserveStacks, 1, 'one reserve was deployed');
  assert.equal(events.busts.length, 0);
  const total = tbl.occupiedSeats().reduce((sum, s) => sum + s.player.stack + s.player.bet + (s.player.totalBet || 0) * 0, 0);
  assert.equal(tbl.seatOf(2).player.stack + tbl.seatOf(2).player.bet >= 9_900, true, 'the loser plays on with a fresh stack');
  assert.equal(total >= 29_800, true);
});

test('a Day 1 flight stops dealing at its advance target and concludes', () => {
  const concluded = [];
  const { room } = harness({
    id: 'day1-stop', seats: 6,
    tournament: { payoutCurve: 'gg', phaseType: 'day1', phaseGroup: 'wk', day1AdvancePct: 15, entrants: 40,
      startingStack: 25_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 1000 },
  });
  room.ops.onDay1Conclude = (info) => concluded.push(info);
  const t1 = room.ensureFlight(1); const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  [1, 2, 3, 4].forEach((id, i) => t1.sit({ id, nick: 'A' + id }, i, 100_000));
  [5, 6, 7].forEach((id, i) => t2.sit({ id, nick: 'B' + id }, i, 100_000));
  t1.handNo = 9; t2.handNo = 9; // play has happened
  assert.equal(room.fieldAtStop(), false, 'seven left, six advance');
  assert.equal(room.canDeal(t1.cfg.id), true);
  t2.stand(7);
  assert.equal(room.fieldAtStop(), true, 'six left: the flight is at its target');
  assert.equal(room.canDeal(t1.cfg.id), false);
  assert.equal(room.canDeal(t2.cfg.id), false);
  room.sweep();
  assert.equal(concluded.length, 1);
  assert.equal(concluded[0].qualifiers.length, 6);
  assert.equal(concluded[0].qualifiers.reduce((sum, q) => sum + q.stack, 0), 600_000);
});

test('a multi-seat satellite stops dealing when players left equal the seats', () => {
  const { room, events } = harness({
    id: 'sat-stop', seats: 6,
    tournament: { payoutCurve: 'gg', mode: 'SATELLITE', satelliteAutoEnd: true, ticket: 'Masters seat', targetBuyin: 2500,
      prizePool: 7500, entrants: 12, startingStack: 10_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 1000 },
  });
  const t1 = room.ensureFlight(1); const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  [1, 2].forEach((id, i) => t1.sit({ id, nick: 'A' + id }, i, 30_000));
  [3, 4].forEach((id, i) => t2.sit({ id, nick: 'B' + id }, i, 30_000));
  t1.handNo = 5; t2.handNo = 5;
  assert.equal(room.payouts().filter((row) => !!row.ticket).length, 3, 'three seats are on offer');
  assert.equal(room.fieldAtStop(), false, 'four left, three seats');
  t2.stand(4);
  assert.equal(room.fieldAtStop(), true);
  assert.equal(room.canDeal(t1.cfg.id), false, 'no further hand once every remaining player has a seat');
  room.sweep();
  assert.equal(events.satWinners.length, 1);
  assert.equal(events.satWinners[0].winners.length, 3);
});

test('survival: no fresh hand after the time limit, and rolled bounties use the durable pool', () => {
  const durable = [];
  const { room } = harness({
    id: 'surv-durable',
    tournament: {
      mode: 'BOUNTY', payoutCurve: 'gg', progressiveBounty: true, bounty: 500, prizePool: 5000,
      timeLimitEndsAt: Date.now() - 1000, survivalTopN: 2, baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  room.ops.addToPrizePool = (_room, amount) => { durable.push(amount); return 9000; };
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Top1', bounty: 1000 }, 0, 50_000);
  tbl.sit({ id: 2, nick: 'Top2', bounty: 500 }, 1, 30_000);
  tbl.sit({ id: 3, nick: 'Short', bounty: 500 }, 2, 5_000);
  assert.equal(room.canStartHand(tbl), false, 'the limit has passed and the cutoff is still owed');
  room.syncLifecycle();
  assert.deepEqual(durable, [500], 'the eliminated bounty is added to the durable pool once');
  assert.equal(room.tournament.prizePool, 9000, 'the room uses the pool the owner published');
  room.syncLifecycle();
  assert.deepEqual(durable, [500]);
});

test('survival: bounties rolled in at the cutoff go to the places still to be played, and the whole pool is paid', () => {
  const { room } = harness({
    id: 'surv-liability', seats: 9,
    tournament: {
      mode: 'BOUNTY', payoutCurve: 'gg', progressiveBounty: true, bounty: 500, prizePool: 30_000, entrants: 30,
      timeLimitEndsAt: Date.now() + 60_000, survivalTopN: 3, baseSb: 50, baseBb: 100, startingStack: 10_000,
      registrationClosesAt: Date.now() - 1000,
    },
  });
  room.ops.addToPrizePool = (_room, amount) => 30_000 + amount;
  const base = room.payouts().map((prize) => prize.amount);
  assert.equal(base.length, 6, 'thirty entries pay six places');
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  [50_000, 40_000, 30_000, 8_000, 5_000].forEach((stack, i) => tbl.sit({ id: i + 1, nick: `P${i + 1}`, bounty: 500 }, i, stack));
  tbl.sit({ id: 6, nick: 'Earlier', bounty: 0 }, 5, 0);
  tbl.handNo = 9;
  // Sixth place busts and is paid before the time limit, from the pool as it stands then.
  const sixth = room.onBust(tbl.cfg.id, { id: 6, nick: 'Earlier' });
  tbl.seats[5].player = null;
  assert.equal(sixth.place, 6);
  assert.equal(sixth.payout, base[5]);

  room.tournament.timeLimitEndsAt = Date.now() - 1; // the limit passes: two players outside the top three go out
  room.syncLifecycle();
  assert.equal(room.tournament.prizePool, 31_000, 'their two bounties joined the pool');
  const paid = room.finished.reduce((sum, finish) => sum + finish.payout, 0);
  const stillToPay = room.payouts().slice(0, 3).reduce((sum, prize) => sum + prize.amount, 0);
  assert.equal(paid + stillToPay, 31_000, 'every chip of the pool has a place');
  assert.deepEqual(room.finished.map((finish) => [finish.place, finish.payout]).sort((a, b) => b[0] - a[0]),
    [[6, base[5]], [5, base[4]], [4, base[3]]], 'places already decided keep the prize of the pool they were decided in');
  assert.ok(room.payouts().slice(0, 3).every((prize, i) => prize.amount > base[i]), 'the three places left share the rolled bounties');

  // A restart after the cutoff keeps the same ladder.
  const { room: restored } = harness({ id: 'surv-liability', seats: 9, tournament: { ...room.tournament } });
  assert.equal(restored.restore(room.snapshot()), true);
  assert.deepEqual(restored.payouts().map((prize) => prize.amount), room.payouts().map((prize) => prize.amount));
});

test('survival: a cutoff taken again after a restart still gives the rolled bounties to the places left', () => {
  // The pool was already raised (and saved) when the server stopped; the room is back as it was
  // before the cutoff, but it is built with the larger pool.
  const { room } = harness({
    id: 'surv-replay', seats: 9,
    tournament: {
      mode: 'BOUNTY', payoutCurve: 'gg', progressiveBounty: true, bounty: 500, prizePool: 30_000, entrants: 30,
      timeLimitEndsAt: Date.now() + 60_000, survivalTopN: 3, baseSb: 50, baseBb: 100, startingStack: 10_000,
      registrationClosesAt: Date.now() - 1000,
    },
  });
  const base = room.payouts().map((prize) => prize.amount);
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  [50_000, 40_000, 30_000, 8_000, 5_000].forEach((stack, i) => tbl.sit({ id: i + 1, nick: `P${i + 1}`, bounty: 500 }, i, stack));
  tbl.sit({ id: 6, nick: 'Earlier', bounty: 0 }, 5, 0);
  tbl.handNo = 9;
  assert.equal(room.onBust(tbl.cfg.id, { id: 6, nick: 'Earlier' }).payout, base[5]);
  tbl.seats[5].player = null;

  room.tournament.prizePool = 31_000; // the durable pool, already including the rolled bounties
  // The owner knows what was added and how many places it was shared between.
  const asked = [];
  room.ops.addToPrizePool = (_room, amount, detail) => { asked.push({ amount, ...detail }); return { pool: 31_000, grewBy: 1_000, places: 3 }; };
  room.tournament.timeLimitEndsAt = Date.now() - 1;
  room.syncLifecycle();
  const paid = room.finished.reduce((sum, finish) => sum + finish.payout, 0);
  const stillToPay = room.payouts().slice(0, 3).reduce((sum, prize) => sum + prize.amount, 0);
  assert.equal(paid + stillToPay, 31_000, 'the whole pool has a place, as in a run without a restart');
  assert.deepEqual(asked, [{ amount: 1_000, places: 3 }], 'the owner is told how many places are left, to save it with the money');
  assert.deepEqual(room.tournament.survivalRollover, { amount: 1_000, places: 3 });
});

test('G22: Featured Final Table rolls blinds back to >= 40 BB and initializes seat selection', () => {
  const { room } = harness({
    id: 'fft-1',
    seats: 6,
    tournament: {
      ggStructure: 'regular', startingStack: 10_000, level: 15, // BB = 2500
      finalTableSeats: 9, featuredFinalTable: true, fftSeatPickEnabled: true, fftHandsPerLevel: 10,
      registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100,
    },
  });
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.sit({ id: 1, nick: 'Small', registeredAt: 200 }, 0, 40_000);
  t2.sit({ id: 2, nick: 'Leader', registeredAt: 100 }, 0, 60_000);
  const formed = room.formFinalTable();
  assert.equal(formed, true);
  assert.ok(room.tournament.fft?.active);
  assert.equal(room.tournament.fft.blindAdjustment.direction, 'rollback');
  assert.ok(room.tournament.fft.blindAdjustment.avgBb >= 40);
  assert.equal(room.tournament.levelEveryHands, 10);
  assert.equal(room.tournament.fft.seatPickActive, true);
  assert.equal(room.tournament.fft.pickQueue[0].id, 1, 'smallest stack picks first');
  // Pick seats
  assert.equal(room.pickFinalTableSeat(2, 5).ok, false, 'out of turn blocked');
  assert.equal(room.pickFinalTableSeat(1, 5).ok, true);
  assert.equal(room.pickFinalTableSeat(2, 2).ok, true);
  assert.equal(room.tournament.fft.seatPickActive, false);
});

test('G20: Room MTT ICM deal pauses hands while proposing and pays agreed splits', () => {
  const { room, events } = harness({
    id: 'deal-room',
    tournament: {
      payoutCurve: 'gg', prizePool: 10_000, entrants: 10, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Big' }, 0, 70_000);
  tbl.sit({ id: 2, nick: 'Small' }, 1, 30_000);
  room.syncLifecycle();
  assert.equal(room.tournament.dealAvailable, true);
  room.toggleDealOptIn(1, true);
  room.toggleDealOptIn(2, true);
  assert.equal(room.mttDeal.phase, 'proposing');
  assert.equal(room.canStartHand(tbl), false, 'dealing paused while deal proposal active');
  const splits = room.mttDeal.splits;
  room.respondDeal(1, true);
  const acc = room.respondDeal(2, true);
  assert.equal(acc.accepted, true);
  assert.equal(room.tournament.dealMade, true);
  // Bust player 2 -> receives agreed ICM split, NOT standard 2nd place
  const rec = room.recordBust({ id: 2, nick: 'Small', tableId: tbl.cfg.id }, 2, 10);
  assert.equal(rec.payout, splits.find((s) => s.id === 2).amount);
  assert.equal(events.busts[0].payout, rec.payout);
});

test('Time-Limited Survival eliminates players outside top N and rolls bounties into pool', () => {
  const { room, events } = harness({
    id: 'surv-1',
    tournament: {
      mode: 'BOUNTY', progressiveBounty: true, bounty: 500, prizePool: 5000,
      timeLimitEndsAt: Date.now() - 1000, survivalTopN: 2,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Top1', bounty: 1000 }, 0, 50_000);
  tbl.sit({ id: 2, nick: 'Top2', bounty: 500 }, 1, 30_000);
  tbl.sit({ id: 3, nick: 'Short', bounty: 500 }, 2, 5_000);
  room.syncLifecycle();
  assert.equal(room.alivePlayers().length, 2);
  assert.equal(events.survival.length, 1);
  assert.equal(room.tournament.prizePool, 5500, 'eliminated bounty rolled into prize pool');
});

test('Review #2: BB ante is dead money excluded from matched totalBet so short all-ins contest the full pot', () => {
  const t = new PokerTable({
    id: 'bb-ante-pot', name: 'BB Ante Pot', game: 'holdem', sb: 50, bb: 100, ante: 100, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000,
    tournament: { ggStructure: 'hyper', startingStack: 5_000, level: 1, anteMode: 'bb', baseSb: 50, baseBb: 100 },
  });
  t.holdStart = true;
  t.sit({ id: 1, nick: 'ShortSB' }, 0, 100);
  t.sit({ id: 2, nick: 'BigBB' }, 1, 1000);
  t.holdStart = false;
  t.startHand();
  // Heads-up: SB posts 50, BB posts 100 + 100 dead BB ante. SB shoves remaining 50 (totalBet = 100).
  const sbPlayer = t.seats[t.sbSeat].player;
  const bbPlayer = t.seats[t.bbSeat].player;
  assert.equal(t.deadAntePot, 100);
  assert.equal(bbPlayer.totalBet, 100, 'BB totalBet excludes dead BB ante');
  t.act(sbPlayer.id, 'allin');
  // Contesting pots must be 300 (100 SB + 100 BB + 100 dead BB ante), with ZERO return to BB!
  const pots = t.settlementPots();
  assert.equal(pots.length, 1);
  assert.equal(pots[0].amount, 300, 'full 300 including dead BB ante is contested');
  assert.equal(t.handReturns.get(bbPlayer.id) || 0, 0, 'no dead ante refunded to BB');
});

test('Review #3: pendingChips from mid-hand rebuy/reserve stack are applied before post-hand bust clearing', () => {
  const busted = [];
  const t = new PokerTable({
    id: 'pending-rebuy', name: 'Rebuy Survive', game: 'holdem', sb: 50, bb: 100, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000,
    tournament: { mode: 'STANDARD', baseSb: 50, baseBb: 100 },
  });
  t.hooks = { onTournamentBust: (_tbl, info) => busted.push(info) };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'Rebuyer' }, 0, 5000);
  t.sit({ id: 2, nick: 'Other' }, 1, 10_000);
  // Simulate losing live stack during hand while holding purchased pendingChips
  const p1 = t.seatOf(1).player;
  p1.stack = 0;
  p1.pendingChips = 5000;
  t.street = 'ended';
  t.nextHandAt = Date.now() - 1;
  t.tick(Date.now());
  assert.equal(busted.length, 0, 'player with purchased pendingChips is NOT busted');
  assert.ok(t.seatOf(1), 'player keeps their seat');
  assert.equal(t.seatOf(1).player.pendingChips, 0);
  assert.ok(t.seatOf(1).player.stack >= 4900, 'pendingChips applied to live stack');
});

test('Review #4: FFT seat pick auto-advances bots, away players, and expired deadlines', () => {
  const { room } = harness({
    id: 'fft-timeout',
    seats: 6,
    tournament: {
      ggStructure: 'regular', startingStack: 10_000, level: 15,
      finalTableSeats: 9, featuredFinalTable: true, fftSeatPickEnabled: true, fftHandsPerLevel: 10,
      registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100,
    },
  });
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.sit({ id: 1, nick: 'AwaySmall', registeredAt: 300 }, 0, 20_000);
  t1.seatOf(1).player.away = true;
  t1.sit({ id: -1, nick: 'BotMid', isBot: true, registeredAt: 200 }, 1, 30_000);
  t2.sit({ id: 2, nick: 'ActiveHuman', registeredAt: 100 }, 0, 60_000);
  room.formFinalTable();
  // AwaySmall and BotMid must be auto-skipped immediately; ActiveHuman is head of queue!
  assert.equal(room.tournament.fft.seatPickActive, true);
  assert.equal(room.tournament.fft.pickQueue[0].id, 2, 'away and bot finalists skipped automatically');
  // Expire ActiveHuman deadline -> seat pick concludes automatically and unblocks dealing!
  const future = room.tournament.fft.pickDeadlineAt + 1000;
  room.advanceFftSeatPick(future);
  assert.equal(room.tournament.fft.seatPickActive, false);
});

test('Review #6: Accepted MTT deal persists across room snapshot and restore', () => {
  const { room } = harness({
    id: 'deal-persist',
    tournament: {
      payoutCurve: 'gg', prizePool: 10_000, entrants: 10, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Big' }, 0, 70_000);
  tbl.sit({ id: 2, nick: 'Small' }, 1, 30_000);
  room.syncLifecycle();
  room.toggleDealOptIn(1, true);
  room.toggleDealOptIn(2, true);
  room.respondDeal(1, true);
  room.respondDeal(2, true);
  const agreedSmall = room.mttDeal.completed.awards.find((a) => a.id === 2).amount;
  const snap = room.snapshot();

  const { room: restored } = harness({
    id: 'deal-persist',
    tournament: {
      payoutCurve: 'gg', prizePool: 10_000, entrants: 10, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  assert.equal(restored.restore(snap), true);
  assert.equal(restored.tournament.dealMade, true);
  const bustRec = restored.recordBust({ id: 2, nick: 'Small', tableId: restored.flights[0].id }, 2, 10);
  assert.equal(bustRec.payout, agreedSmall, 'restored room pays the agreed ICM split');
});

test('Review #7: Phased Day 1 flight concludes at advancing threshold and emits survivor stacks', () => {
  let concluded = null;
  const { room } = harness({
    id: 'day1-flight',
    tournament: {
      phaseType: 'day1', phaseGroup: 'weekender-test', day1AdvancePct: 20, entrants: 10,
      registrationClosesAt: Date.now() - 1000, baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  room.ops.onDay1Conclude = (payload) => { concluded = payload; };
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.handNo = 4;
  tbl.sit({ id: 1, nick: 'Bag1' }, 0, 55_000);
  tbl.sit({ id: 2, nick: 'Bag2' }, 1, 45_000);
  room.syncLifecycle();
  assert.ok(concluded, 'Day 1 concluded when 2 of 10 (20%) survived');
  assert.equal(concluded.phaseGroup, 'weekender-test');
  assert.deepEqual(concluded.qualifiers.map((q) => [q.id, q.stack]), [[1, 55_000], [2, 45_000]]);
  assert.equal(room.winner.day1Complete, true);
});

test('Review #8: N-Stack reserve-stack consumption persists across room snapshot/restore', () => {
  const { room } = harness({
    id: 'nstack-persist',
    tournament: { nStacks: 3, startingStack: 10_000, registrationClosesAt: Date.now() + 60_000, baseSb: 50, baseBb: 100 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Hero' }, 0, 10_000);
  assert.equal(tbl.seatOf(1).player.reserveStacks, 2);
  tbl.applyReserveStack(1, 10_000, 2);
  assert.equal(tbl.seatOf(1).player.stack, 30_000);
  assert.equal(tbl.seatOf(1).player.reserveStacks, 0);

  const snap = room.snapshot();
  const { room: restored } = harness({
    id: 'nstack-persist',
    tournament: { nStacks: 3, startingStack: 10_000, registrationClosesAt: Date.now() - 1000, baseSb: 50, baseBb: 100 },
  });
  assert.equal(restored.restore(snap), true);
  const restoredHero = restored.ops.table(restored.flights[0].id).seatOf(1).player;
  assert.equal(restoredHero.stack, 30_000);
  assert.equal(restoredHero.reserveStacks, 0, 'consumed reserves are not re-granted on restore');
  restored.syncLifecycle();
  assert.equal(restoredHero.stack, 30_000, 'late-reg close does not mint duplicate chips');
});

test('Review #9: ICM deal defers calculation while a hand is live and settles on post-hand stacks', () => {
  const { room } = harness({
    id: 'deal-defer',
    tournament: {
      payoutCurve: 'gg', prizePool: 10_000, entrants: 10, registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 50_000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 50_000);
  // Simulate a live hand where player B committed chips
  tbl.street = 'flop';
  tbl.seatOf(2).player.stack = 0;

  room.toggleDealOptIn(1, true);
  const res = room.toggleDealOptIn(2, true);
  assert.equal(res.ok, true);
  assert.equal(room.mttDeal.phase, 'pending', 'proposal deferred while hand is live');
  assert.equal(room.mttDeal.splits, null);
  assert.equal(room.respondDeal(1, true).ok, false, 'cannot accept while hand is live');

  // Hand finishes with settled stacks (60k vs 40k)
  tbl.street = 'idle';
  tbl.nextHandAt = 0;
  tbl.seatOf(1).player.stack = 60_000;
  tbl.seatOf(2).player.stack = 40_000;
  room.sweep();
  assert.equal(room.mttDeal.phase, 'proposing', 'proposal computed once hand settled');
  const splitA = room.mttDeal.splits.find((s) => s.id === 1).amount;
  const splitB = room.mttDeal.splits.find((s) => s.id === 2).amount;
  assert.ok(splitA > splitB && splitB > 0, 'splits reflect settled 60k/40k stacks');
});

test('Review #10: FFT hand-based blind levels advance relative to the activation level', () => {
  const { room } = harness({
    id: 'fft-advance',
    seats: 6,
    tournament: {
      ggStructure: 'regular', startingStack: 10_000, level: 8,
      finalTableSeats: 9, featuredFinalTable: true, fftSeatPickEnabled: false, fftHandsPerLevel: 10,
      registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100,
    },
  });
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.handNo = 42;
  t1.sit({ id: 1, nick: 'P1' }, 0, 25_000);
  t2.sit({ id: 2, nick: 'P2' }, 0, 25_000);
  assert.equal(room.formFinalTable(), true);
  const activatedLevel = room.tournament.level;
  assert.ok(activatedLevel >= 2);
  assert.equal(room.tournament.levelBase, activatedLevel);
  assert.equal(room.tournament.levelHandBase, 42);

  // After 10 hands on the final table, blinds advance by +1 relative to activatedLevel
  t1.handNo = 52;
  t1.tick(Date.now());
  assert.equal(room.tournament.level, activatedLevel + 1);
});

test('Review #11: MTT deal opt-in is blocked while late registration is open or across multiple flights', () => {
  const { room } = harness({
    id: 'deal-open-reg',
    tournament: {
      payoutCurve: 'gg', prizePool: 10_000, entrants: 10,
      registrationClosesAt: Date.now() + 3_600_000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 50_000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 50_000);
  assert.equal(room.toggleDealOptIn(1, true).ok, false, 'deal blocked while late reg open');

  // Even after late reg closes, multi-table deals are blocked
  room.tournament.registrationClosesAt = Date.now() - 1000;
  const tbl2 = room.ensureFlight(2);
  tbl2.holdStart = true;
  tbl2.sit({ id: 3, nick: 'C' }, 0, 50_000);
  assert.equal(room.toggleDealOptIn(1, true).ok, false, 'deal blocked across multiple tables');
});

test('Review #12: Funded mystery envelope pool and drawn history survive snapshot and restore', () => {
  const { room } = harness({
    id: 'mystery-persist',
    tournament: {
      mode: 'MYSTERY', bounty: 1000, mysteryFunded: true, mysteryBountyPool: 8000,
      entrants: 8, payoutCurve: 'gg', registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 20_000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 20_000);
  tbl.sit({ id: 3, nick: 'C' }, 2, 20_000);
  room.syncLifecycle();
  assert.deepEqual(room.payouts(), [], 'funded envelopes do not create zero-value cash places');
  assert.equal(room.tournament.mysteryItmUnlocked, true);
  assert.equal(room.tournament.mysteryPool.envelopes.length, 2);
  // Simulate drawing one envelope
  const drawn = room.tournament.mysteryPool.envelopes.pop();
  room.tournament.mysteryPool.drawn.push(drawn);
  const expectedRemaining = [...room.tournament.mysteryPool.envelopes];

  const snap = room.snapshot();
  const { room: restored } = harness({
    id: 'mystery-persist',
    tournament: {
      mode: 'MYSTERY', bounty: 1000, mysteryFunded: true, mysteryBountyPool: 8000,
      entrants: 8, payoutCurve: 'gg', registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  assert.equal(restored.restore(snap), true);
  restored.syncLifecycle();
  assert.equal(restored.tournament.mysteryItmUnlocked, true);
  assert.deepEqual(restored.tournament.mysteryPool.envelopes, expectedRemaining);
  assert.deepEqual(restored.tournament.mysteryPool.drawn, [drawn]);
});

test('Review #13: Survival cutoff ranks eliminated players from smallest stack upward', () => {
  const { room } = harness({
    id: 'survival-order',
    tournament: {
      timeLimitEndsAt: Date.now() - 1000, survivalTopN: 2,
      payoutCurve: 'gg', prizePool: 10_000, entrants: 8,
      baseSb: 50, baseBb: 100, startingStack: 10_000,
    },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Top1' }, 0, 50_000);
  tbl.sit({ id: 2, nick: 'Top2' }, 1, 30_000);
  tbl.sit({ id: 3, nick: 'ElimLarger' }, 2, 15_000);
  tbl.sit({ id: 4, nick: 'ElimSmallest' }, 3, 5_000);
  room.syncLifecycle();
  const f3 = room.finished.find((f) => f.id === 3);
  const f4 = room.finished.find((f) => f.id === 4);
  assert.equal(f3.place, 3, 'larger eliminated stack finishes 3rd');
  assert.equal(f4.place, 4, 'smallest eliminated stack finishes 4th');
  assert.ok((f3.payout || 0) >= (f4.payout || 0));
});

test('Review #14: Restored FFT room preserves flight handNo for hand-based blind levels', () => {
  const { room } = harness({
    id: 'fft-handno',
    seats: 6,
    tournament: {
      ggStructure: 'regular', startingStack: 10_000, level: 8,
      finalTableSeats: 9, featuredFinalTable: true, fftSeatPickEnabled: false, fftHandsPerLevel: 10,
      registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100,
    },
  });
  const t1 = room.ensureFlight(1);
  const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  t1.handNo = 100;
  t1.sit({ id: 1, nick: 'P1' }, 0, 25_000);
  t2.sit({ id: 2, nick: 'P2' }, 0, 25_000);
  assert.equal(room.formFinalTable(), true);
  const activatedLevel = room.tournament.level;
  t1.handNo = 120;
  t1.tick(Date.now());
  assert.equal(room.tournament.level, activatedLevel + 2);

  const snap = room.snapshot();
  const { room: restored } = harness({
    id: 'fft-handno',
    seats: 6,
    tournament: {
      ggStructure: 'regular', startingStack: 10_000, level: 1,
      finalTableSeats: 9, featuredFinalTable: true, fftSeatPickEnabled: false, fftHandsPerLevel: 10,
      registrationClosesAt: Date.now() - 1000,
      baseSb: 50, baseBb: 100,
    },
  });
  assert.equal(restored.restore(snap), true);
  const rt = restored.flights[0] && restored.ops.table(restored.flights[0].id);
  assert.ok(rt.handNo >= 120, 'handNo restored on final table');
  rt.street = 'idle';
  rt.handNo = 130;
  rt.tick(Date.now());
  assert.equal(restored.tournament.level, activatedLevel + 3, 'next 10 post-recovery hands advance blind level');
});

test('a shootout has no joint bubble round: tables keep dealing at paid places + 1', () => {
  const { room } = harness({
    id: 'shootout-bubble', seats: 6,
    tournament: { payoutCurve: 'gg', mode: 'SHOOTOUT', startingStack: 10_000, entrants: 18, prizePool: 18_000,
      baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 1000 },
  });
  const sizes = [1, 1, 3]; // five left; four places are paid
  const tables = sizes.map((n, i) => {
    const t = room.ensureFlight(i + 1);
    t.holdStart = true;
    for (let s = 0; s < n; s += 1) t.sit({ id: (i + 1) * 10 + s, nick: `T${i + 1}S${s}` }, s, 10_000);
    t.handNo = 4;
    return t;
  });
  assert.equal(room.refreshBubble(), false);
  assert.equal(room.tournament.handForHand, false);
  assert.equal(room.canDeal(tables[2].cfg.id), true, 'the table still playing is dealt its next hand');
  assert.equal(room.canStartHand(tables[2]), true);
  assert.equal(room.canStartHand(tables[0]), false, 'a table winner waits for the round to finish');
});

test('an unanswered deal proposal lapses and the final table deals again', () => {
  const { room } = harness({
    id: 'deal-lapse', seats: 6,
    tournament: { payoutCurve: 'gg', prizePool: 10_000, entrants: 10, startingStack: 10_000, baseSb: 50, baseBb: 100,
      registrationClosesAt: Date.now() - 1000 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 60_000);
  tbl.sit({ id: 2, nick: 'B' }, 1, 40_000);
  assert.equal(room.toggleDealOptIn(1, true).ok, true);
  assert.equal(room.toggleDealOptIn(2, true).ok, true);
  assert.equal(room.mttDeal.phase, 'proposing');
  assert.ok(room.mttDeal.voteEndsAt > Date.now(), 'the proposal has an answer deadline');
  assert.equal(room.tournament.dealState.voteEndsAt, room.mttDeal.voteEndsAt, 'the players are shown the deadline');
  assert.equal(room.canStartHand(tbl), false, 'dealing waits for the vote');
  assert.equal(room.snapshot().mttDeal.voteEndsAt, room.mttDeal.voteEndsAt, 'the deadline survives a restart');
  room.respondDeal(1, true);
  // Player 2 never answers.
  room.mttDeal.voteEndsAt = Date.now() - 1;
  assert.equal(room.canStartHand(tbl), true, 'the lapsed proposal no longer holds the table');
  assert.equal(room.mttDeal.phase, 'idle');
  assert.equal(room.mttDeal.completed, null, 'nothing was agreed or paid');
  assert.equal(room.tournament.dealState.voteEndsAt, null, 'no deadline once the vote is over');
  assert.deepEqual(room.mttDeal.optIns, []);
});

test('a finalist leaving during a deal vote withdraws the proposal', () => {
  const { room } = harness({
    id: 'deal-leaver', seats: 6,
    tournament: { payoutCurve: 'gg', prizePool: 10_000, entrants: 10, startingStack: 10_000, baseSb: 50, baseBb: 100,
      registrationClosesAt: Date.now() - 1000 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  for (const id of [1, 2, 3]) tbl.sit({ id, nick: `P${id}` }, id - 1, 30_000);
  for (const id of [1, 2, 3]) assert.equal(room.toggleDealOptIn(id, true).ok, true);
  assert.equal(room.mttDeal.phase, 'proposing');
  assert.equal(room.respondDeal(1, true).ok, true);

  const leaver = tbl.seatOf(3).player;
  const finish = room.onLeave(tbl.cfg.id, leaver);
  tbl.seats[2].player = null;
  assert.equal(finish.place, 3, 'the leaver takes third place');

  assert.equal(room.mttDeal.phase, 'idle', 'the proposal for three players is gone');
  assert.equal(room.mttDeal.splits, null);
  assert.deepEqual(room.mttDeal.optIns, []);
  assert.equal(room.respondDeal(2, true).ok, false, 'the old proposal can no longer be accepted');
  assert.equal(room.mttDeal.completed, null, 'no deal was made over a share nobody will receive');
  assert.equal(room.canStartHand(tbl), true, 'play goes on for the two left');
});

test('a deal vote holds dealing in an older format too, and a lapsed vote lets it deal again', () => {
  // An older (non-GG) managed event: production does not ask the room before each hand, so the
  // only gate is the table's own room pause. The harness hook is removed to match that.
  const { room } = harness({
    id: 'deal-legacy', seats: 6,
    tournament: { prizePool: 10_000, entrants: 10, startingStack: 10_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 1000 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.hooks = {};
  for (const id of [1, 2, 3]) tbl.sit({ id, nick: `P${id}` }, id - 1, 30_000);
  for (const id of [1, 2, 3]) assert.equal(room.toggleDealOptIn(id, true).ok, true);
  assert.equal(room.mttDeal.phase, 'proposing');

  tbl.holdStart = false;
  tbl.maybeStart();
  assert.equal(tbl.handInProgress(), false, 'no hand starts while the finalists are voting');

  room.mttDeal.voteEndsAt = Date.now() - 1; // nobody answered in time
  room.sweep();
  assert.equal(room.mttDeal.phase, 'idle');
  assert.equal(tbl.handInProgress(), true, 'the table deals again by itself');
});

test('tables held by a deal vote deal again however the vote ends', () => {
  const heldTable = (id) => {
    const { room } = harness({
      id, seats: 6,
      tournament: { prizePool: 10_000, entrants: 10, startingStack: 10_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 1000 },
    });
    const tbl = room.ensureFlight(1);
    tbl.holdStart = true;
    tbl.hooks = {}; // the production gate of an older format: the table's room pause only
    for (const pid of [1, 2, 3]) tbl.sit({ id: pid, nick: `P${pid}` }, pid - 1, 30_000);
    for (const pid of [1, 2, 3]) assert.equal(room.toggleDealOptIn(pid, true).ok, true);
    tbl.holdStart = false;
    tbl.maybeStart();
    assert.equal(tbl.handInProgress(), false, 'held while the finalists vote');
    return { room, tbl };
  };

  const withdrawn = heldTable('deal-withdrawn');
  assert.equal(withdrawn.room.toggleDealOptIn(1, false).ok, true, 'a finalist takes their request back');
  assert.equal(withdrawn.room.mttDeal.phase, 'idle');
  withdrawn.room.sweep();
  assert.equal(withdrawn.tbl.handInProgress(), true, 'a withdrawn request frees the table');

  const left = heldTable('deal-left');
  left.room.onLeave(left.tbl.cfg.id, left.tbl.seatOf(3).player);
  left.tbl.seats[2].player = null;
  assert.equal(left.room.mttDeal.phase, 'idle');
  left.room.sweep();
  assert.equal(left.tbl.handInProgress(), true, 'a finalist leaving frees the table for the two left');
});

test('a proposal is void once its players are not the players left', () => {
  const players = [1, 2, 3].map((id) => ({ id, nick: `P${id}`, stack: 30_000 }));
  const proposal = { ...createMttDeal({ payoutCurve: 'gg' }), allowed: true, phase: 'proposing', optIns: [1, 2, 3],
    splits: players.map((p) => ({ ...p, amount: 3_333 })), accepts: [1] };
  const res = respondMttDeal(proposal, { playerId: 2, accept: true, alivePlayers: players.slice(0, 2) });
  assert.equal(res.ok, false, 'two players cannot accept a three-way split');
  assert.equal(voidMttDealOnFieldChange(proposal, players).changed, false, 'same players: the proposal stands');
  const voided = voidMttDealOnFieldChange(proposal, players.slice(0, 2));
  assert.equal(voided.changed, true);
  assert.equal(voided.deal.phase, 'idle');
  assert.equal(voided.deal.splits, null);
  assert.equal(proposal.phase, 'proposing', 'the input is not changed in place');
});

test('an N-Stack player starts with the number of stacks they chose', () => {
  const seatWith = (id, tournament, registrant) => {
    const { room } = harness({ id, seats: 6, tournament: { payoutCurve: 'gg', startingStack: 10_000, baseSb: 50, baseBb: 100, ...tournament } });
    const { failed } = room.seatRegistrants([{ id: 1, nick: 'A', ...registrant }, { id: 2, nick: 'B' }], { stack: 10_000 });
    assert.deepEqual(failed, []);
    return (pid) => room.tableOf(pid).seatOf(pid).player;
  };
  // The first hand is dealt at once, so a blind may already be out of the stack.
  const inPlay = (p) => p.stack + (p.totalBet || 0);
  const three = seatWith('nstack-choice', { nStacks: 3 }, { startStacks: 2 });
  assert.equal(inPlay(three(1)), 20_000);
  assert.equal(three(1).reserveStacks, 1);
  assert.equal(inPlay(three(2)), 10_000, 'no choice made: one stack in play');
  assert.equal(three(2).reserveStacks, 2);

  const all = seatWith('nstack-all', { nStacks: 3 }, { startStacks: 3 });
  assert.equal(inPlay(all(1)), 30_000);
  assert.equal(all(1).reserveStacks, 0);

  const ordinary = seatWith('nstack-none', {}, { startStacks: 3 });
  assert.equal(inPlay(ordinary(1)), 10_000, 'an ordinary event has one stack whatever is asked');
});

test('the choice of starting stacks is a whole number from 1 to the number of stacks', () => {
  assert.equal(parseStartStacks(undefined, 3), 1, 'no choice means one stack');
  assert.equal(parseStartStacks(2, 3), 2);
  assert.equal(parseStartStacks(3, 3), 3);
  for (const bad of [0, 4, 1.5, '2', null, NaN]) assert.equal(parseStartStacks(bad, 3), null, `${bad} is refused`);
  assert.equal(parseStartStacks(undefined, 1), 1);
  assert.equal(parseStartStacks(2, 1), null, 'an ordinary event has no choice to make');
});

test('a Day 1 flight down to one player before late registration closes pays nothing and still qualifies them', () => {
  const closesAt = Date.now() + 60_000;
  const { room, events } = harness({
    id: 'day1-lone', seats: 6,
    tournament: { payoutCurve: 'gg', phaseType: 'day1', phaseGroup: 'wk', day1AdvancePct: 15, prizePool: 50_000, entrants: 2,
      startingStack: 10_000, baseSb: 50, baseBb: 100, registrationClosesAt: closesAt },
  });
  const concluded = [];
  room.ops.onDay1Conclude = (info) => concluded.push(info);
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Survivor' }, 0, 20_000);
  tbl.sit({ id: 2, nick: 'Out' }, 1, 0);
  tbl.handNo = 3;
  room.onBust(tbl.cfg.id, { id: 2, nick: 'Out' });
  tbl.seats[1].player = null;

  room.sweep();
  assert.deepEqual(events.winners, [], 'no champion and no prize: the money belongs to the Final Phase');
  assert.equal(room.winner, null, 'the survivor waits for late registration to close');
  assert.deepEqual(concluded, []);

  room.tournament.registrationClosesAt = Date.now() - 1; // late registration is over
  room.sweep();
  assert.deepEqual(events.winners, []);
  assert.equal(concluded.length, 1, 'the flight ends by qualification');
  assert.deepEqual(concluded[0].qualifiers.map((q) => [q.id, q.stack]), [[1, 20_000]]);
  assert.equal(room.winner.day1Complete, true);
});

test('no finish in a Day 1 flight carries a prize, not even the last player leaving', () => {
  const { room, events } = harness({
    id: 'day1-leave', seats: 6,
    tournament: { payoutCurve: 'gg', phaseType: 'day1', phaseGroup: 'wk', day1AdvancePct: 15, prizePool: 50_000, entrants: 2,
      startingStack: 10_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() + 60_000 },
  });
  assert.deepEqual(room.payouts(), [], 'a Day 1 flight has no prize ladder: the pool belongs to the Final Phase');
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Leaver' }, 0, 20_000);
  tbl.sit({ id: 2, nick: 'Out' }, 1, 0);
  tbl.handNo = 3;
  assert.equal(room.onBust(tbl.cfg.id, { id: 2, nick: 'Out' }).payout, 0);
  tbl.seats[1].player = null;

  const finish = room.onLeave(tbl.cfg.id, tbl.seatOf(1).player);
  assert.equal(finish.place, 1);
  assert.equal(finish.payout, 0, 'leaving cannot cash out money reserved for the Final Phase');
  assert.deepEqual(events.winners, []);
  assert.ok(events.busts.every((bust) => bust.payout === 0));
  assert.ok(room.finished.every((record) => record.payout === 0), 'nothing is left for a later settlement to pay');
});

test('finishes recorded while late registration was open are handed over once it closes', () => {
  const { room } = harness({
    id: 'places-final', seats: 6,
    tournament: { payoutCurve: 'gg', prizePool: 100_000, entrants: 100, startingStack: 10_000, baseSb: 50, baseBb: 100,
      registrationClosesAt: Date.now() + 60_000 },
  });
  const handed = [];
  room.ops.onPlacesFinal = (_room, info) => handed.push(info.finished.map((f) => [f.id, f.place]));
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  for (const id of [1, 2, 3]) tbl.sit({ id, nick: `P${id}` }, id - 1, id === 3 ? 0 : 10_000);
  tbl.handNo = 4;
  room.onBust(tbl.cfg.id, { id: 3, nick: 'P3' });
  tbl.seats[2].player = null;

  room.syncLifecycle();
  assert.deepEqual(handed, [], 'places can still change while players may enter');

  room.tournament.registrationClosesAt = Date.now() - 1;
  room.syncLifecycle();
  assert.equal(handed.length, 1, 'once registration is closed the places are final');
  assert.deepEqual(handed[0], [[3, room.finished[0].place]]);
  room.syncLifecycle();
  assert.equal(handed.length, 1, 'and they are handed over once');
});

test('knockout awards held until the money survive a restart', () => {
  const tournament = { payoutCurve: 'gg', mode: 'BOUNTY', bountyVariant: 'itm_only', bounty: 500, prizePool: 10_000, entrants: 20,
    startingStack: 10_000, baseSb: 50, baseBb: 100 };
  const { room } = harness({ id: 'itm-bounty', seats: 6, tournament });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Hunter' }, 0, 20_000);
  tbl.sit({ id: 2, nick: 'Other' }, 1, 10_000);
  tbl.seatOf(1).player.pendingBounty = 500; // one knockout before the money: paid when it is reached

  const { room: restored } = harness({ id: 'itm-bounty', seats: 6, tournament });
  assert.equal(restored.restore(room.snapshot()), true);
  const again = restored.ops.table(restored.flights[0].id);
  assert.equal(again.seatOf(1).player.pendingBounty, 500, 'the award is still owed after a restart');
  assert.equal(again.seatOf(2).player.pendingBounty, 0);
});

test('chips bought during a hand move with a player who changes table', () => {
  const { room } = harness({
    id: 'pending-move', seats: 6,
    tournament: { payoutCurve: 'gg', rebuyMax: -1, rebuyUntilLevel: 6, startingStack: 10_000, baseSb: 50, baseBb: 100 },
  });
  const t1 = room.ensureFlight(1); const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  [1, 2, 3, 4].forEach((id, i) => t1.sit({ id, nick: 'A' + id }, i, 10_000));
  [5, 6].forEach((id, i) => t2.sit({ id, nick: 'B' + id }, i, 10_000));
  const buyer = t1.seatOf(1).player;
  buyer.stack = 5_000; buyer.pendingChips = 10_000; buyer.rebuysUsed = 1; // a rebuy paid mid-hand
  assert.ok(room.movePlayer({ playerId: 1, from: t1.cfg.id, to: t2.cfg.id }, 'balance'));
  const moved = t2.seatOf(1).player;
  assert.equal(moved.stack, 5_000);
  assert.equal(moved.pendingChips, 10_000, 'the paid chips arrive with the player');
  assert.equal(moved.rebuysUsed, 1);
});

test('the survival cutoff ranks everyone it removes against one field and pays nobody outside the money', () => {
  const { room, events } = harness({
    id: 'surv-field', seats: 9,
    tournament: { payoutCurve: 'gg', mode: 'BOUNTY', progressiveBounty: true, bounty: 500, prizePool: 20_000, entrants: 40,
      timeLimitEndsAt: Date.now() - 1000, survivalTopN: 9, baseSb: 50, baseBb: 100, startingStack: 10_000 },
  });
  room.ops.addToPrizePool = () => 20_000;
  for (let f = 0; f < 4; f += 1) {
    const t = room.ensureFlight(f + 1);
    t.holdStart = true;
    for (let s = 0; s < 8; s += 1) t.sit({ id: f * 10 + s + 1, nick: `F${f}S${s}`, bounty: 500 }, s, 10_000 + f * 100 + s);
    t.handNo = 3;
  }
  // 32 alive of 40 entries; 8 already out with nothing.
  for (let i = 0; i < 8; i += 1) room.finished.push({ id: 900 + i, nick: 'Out' + i, place: 40 - i, payout: 0 });
  room.syncLifecycle();
  assert.equal(room.alivePlayers().length, 9);
  const cut = events.busts.filter((b) => b.place >= 10);
  assert.equal(cut.length, 23);
  assert.deepEqual(cut.filter((b) => b.payout > 0), [], 'places 10 and below are outside the money');
});

test('a bubble round does not wait for a flight that will never deal again', () => {
  const { room } = harness({
    id: 'round-stop', seats: 6,
    tournament: { payoutCurve: 'gg', phaseType: 'day1', phaseGroup: 'wk', day1AdvancePct: 15, entrants: 40,
      startingStack: 25_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 1000 },
  });
  const t1 = room.ensureFlight(1); const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  [1, 2, 3].forEach((id, i) => t1.sit({ id, nick: 'A' + id }, i, 100_000));
  [4, 5, 6].forEach((id, i) => t2.sit({ id, nick: 'B' + id }, i, 100_000));
  t1.handNo = 9; t2.handNo = 9;
  room.roundDue = new Set([t2.cfg.id]); // the other flight still owed its hand of the round
  assert.equal(room.fieldAtStop(), true, 'six left, six advance: no flight deals again');
  assert.equal(room.roundFinished(), true, 'so the round is over and its busts can be ranked');
});

test('the final-table barrier ignores a busted seat that awaits its post-hand tick', () => {
  const { room } = harness({
    id: 'ft-busted', seats: 9,
    tournament: { payoutCurve: 'gg', featuredFinalTable: true, finalTableSeats: 9, startingStack: 20_000,
      baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 60_000 },
  });
  const t1 = room.ensureFlight(1); const t2 = room.ensureFlight(2);
  t1.holdStart = true; t2.holdStart = true;
  [1, 2, 3, 4, 5, 6].forEach((id, i) => t1.sit({ id, nick: 'A' + id }, i, 30_000));
  [7, 8, 9, 10].forEach((id, i) => t2.sit({ id, nick: 'B' + id }, i, 30_000));
  assert.equal(room.canStartHand(t1), true, 'ten players do not fit a nine-seat final table');
  t2.seatOf(10).player.stack = 0; // just knocked out; the seat clears on the next tick
  assert.equal(room.canStartHand(t1), false, 'nine are left: no fresh hand before the final table forms');
});

test('G22: seat selection that runs out as a hand is being started deals one hand, not two', () => {
  // The table asks the room whether it may deal; the room resolves an expired pick while it
  // answers, and used to start the table itself. The table then dealt again on top of that
  // hand, and the blinds and ante posted in the first one were gone (2,000 chips at level 10).
  const { room } = harness({
    id: 'fft-one-hand', seats: 9,
    tournament: { payoutCurve: 'gg', featuredFinalTable: true, fftSeatPickEnabled: true, finalTableSeats: 9,
      startingStack: 30_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 60_000 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  [1, 2, 3].forEach((id, i) => tbl.sit({ id, nick: 'A' + id }, i, 30_000));
  room.finalTable = true;
  room.tournament.fft = { active: true, seatPickActive: true, pickQueue: [{ id: 2, nick: 'A2' }], lockedSeats: [], pickDeadlineAt: Date.now() - 1, levelEveryHands: 10 };
  tbl.holdStart = false;
  tbl.maybeStart();
  assert.equal(room.tournament.fft.seatPickActive, false, 'the expired pick is resolved');
  assert.equal(tbl.handInProgress(), true);
  assert.equal(tbl.handNo, 1, 'one hand is dealt');
  const chips = tbl.occupiedSeats().reduce((sum, seat) => sum + seat.player.stack, 0) + tbl.pot + tbl.occupiedSeats().reduce((sum, seat) => sum + seat.player.bet, 0);
  assert.equal(chips, 90_000, 'every chip is in a stack or in the pot');
});

test('featured final table state survives a snapshot and restore', () => {
  const make = () => harness({
    id: 'fft-restore', seats: 9,
    tournament: { payoutCurve: 'gg', featuredFinalTable: true, fftSeatPickEnabled: true, finalTableSeats: 9,
      startingStack: 20_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 60_000 },
  });
  const a = make();
  const tbl = a.room.ensureFlight(1);
  tbl.holdStart = true;
  [1, 2, 3].forEach((id, i) => tbl.sit({ id, nick: 'A' + id }, i, 30_000));
  a.room.finalTable = true;
  a.room.tournament.fft = { active: true, seatPickActive: true, pickQueue: [{ id: 2, nick: 'A2' }], lockedSeats: [0], pickDeadlineAt: Date.now() + 5000, levelEveryHands: 10 };
  const saved = JSON.parse(JSON.stringify(a.room.snapshot()));
  const b = make();
  b.room.restore(saved);
  assert.deepEqual(b.room.tournament.fft.lockedSeats, [0]);
  assert.equal(b.room.tournament.fft.active, true);
  assert.equal(b.room.tournament.fft.pickQueue[0].id, 2);
});

test('a knockout whose pots were lost in a restart reports its bounty once instead of dropping it', () => {
  const reported = [];
  const t = new PokerTable({
    id: 'pko-restored', name: 'PKO', game: 'holdem', sb: 50, bb: 100, ante: 0, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000,
    tournament: { payoutCurve: 'gg', mode: 'BOUNTY', progressiveBounty: true, bounty: 500, startingStack: 10_000, level: 1, baseSb: 50, baseBb: 100 },
  });
  t.hooks = { onUnattributedBounty: (_table, info) => reported.push(info) };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'Winner', bounty: 500 }, 0, 20_000);
  t.sit({ id: 2, nick: 'Busted', bounty: 750 }, 1, 0);
  // Restored after the showdown: the busted seat is still there, the pots are not.
  t.bountyPots = [];
  const busted = t.seatOf(2).player;
  t.payBounty(busted, 1);
  t.payBounty(busted, 1);
  assert.deepEqual(reported, [{ bustedId: 2, head: 750 }]);
});

test('a fixed-bounty knockout whose pots were lost in a restart reports its fixed bounty once', () => {
  const reported = [];
  const t = new PokerTable({
    id: 'ko-restored', name: 'Knockout', game: 'holdem', sb: 50, bb: 100, ante: 0, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000,
    tournament: { payoutCurve: 'gg', mode: 'BOUNTY', bounty: 400, startingStack: 10_000, level: 1, baseSb: 50, baseBb: 100 },
  });
  t.hooks = { onUnattributedBounty: (_table, info) => reported.push(info) };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'Winner' }, 0, 20_000);
  t.sit({ id: 2, nick: 'Busted' }, 1, 0);
  t.bountyPots = [];
  const busted = t.seatOf(2).player;
  t.payBounty(busted, 1);
  t.payBounty(busted, 1);
  assert.deepEqual(reported, [{ bustedId: 2, head: 400 }], 'the fixed bounty, never a grown head');
});

test('a legacy fixed-bounty table without the GG curve does not report lost knockouts', () => {
  const reported = [];
  const t = new PokerTable({
    id: 'legacy-ko', name: 'Legacy', game: 'holdem', sb: 50, bb: 100, ante: 0, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000,
    tournament: { mode: 'BOUNTY', bounty: 400, startingStack: 10_000, level: 1, baseSb: 50, baseBb: 100 },
  });
  t.hooks = { onUnattributedBounty: (_table, info) => reported.push(info) };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'Winner' }, 0, 20_000);
  t.sit({ id: 2, nick: 'Busted' }, 1, 0);
  t.bountyPots = [];
  t.payBounty(t.seatOf(2).player, 1);
  assert.deepEqual(reported, []);
});

const pkoTable = (id, tournament = {}) => new PokerTable({
  id, name: 'PKO', game: 'holdem', sb: 50, bb: 100, ante: 0, seats: 6, min_buyin: 10_000, max_buyin: 10_000,
  tournament: { payoutCurve: 'gg', mode: 'BOUNTY', progressiveBounty: true, bounty: 500, startingStack: 10_000, level: 1, baseSb: 50, baseBb: 100, ...tournament },
});

test('a table lists the knockouts its post-hand tick has still to settle, with who won each', () => {
  const t = pkoTable('pko-pending');
  t.holdStart = true;
  t.sit({ id: 1, nick: 'Winner', bounty: 500 }, 0, 20_000);
  t.sit({ id: 2, nick: 'Busted', bounty: 750 }, 1, 0);
  t.sit({ id: 3, nick: 'Reloading', bounty: 500 }, 2, 0);
  t.seatOf(2).player.totalBet = 10_000;
  t.seatOf(3).player.totalBet = 10_000;
  t.seatOf(3).player.pendingChips = 10_000; // bought chips: not out when the tick runs
  t.bountyPots = [{ eligible: [1, 2, 3], winners: [{ id: 1, nick: 'Winner', invested: 10_000 }] }];
  assert.deepEqual(t.pendingKnockouts(), [{ id: 2, winners: [1] }]);
  // A knockout whose award exists is being paid or is paid: it is not waiting any more.
  t.bountyAwards.set(2, { paid: true });
  assert.deepEqual(t.pendingKnockouts(), []);
});

test('a knockout saved with its winners is paid to them after a restart, not kept for the champion', () => {
  const unattributed = [], paid = [];
  const t = pkoTable('pko-kept-winners');
  t.hooks = { onUnattributedBounty: (_table, info) => unattributed.push(info), onBounty: (_table, award) => paid.push(award.shares.map(share => [share.winnerId, share.amount, share.bountyAdd])) };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'First', bounty: 500 }, 0, 12_000);
  t.sit({ id: 3, nick: 'Second', bounty: 500 }, 2, 8_000);
  t.sit({ id: 2, nick: 'Busted', bounty: 750 }, 1, 0);
  // Restored after the showdown: the pots are gone, the room saved who won the knockout.
  t.bountyPots = [];
  t.restoreKnockouts([{ id: 2, winners: [1, 3] }]);
  const busted = t.seatOf(2).player;
  t.payBounty(busted, 1);
  t.payBounty(busted, 1);
  assert.deepEqual(paid, [[[1, 188, 188], [3, 187, 187]]], 'half in cash, half onto the winners\' bounties, split as in an uninterrupted hand');
  assert.equal(t.seatOf(1).player.bounty, 688);
  assert.equal(t.seatOf(3).player.bounty, 687);
  assert.deepEqual(unattributed, []);
});

test('a saved knockout whose winner is no longer at the table is still kept for the champion', () => {
  const unattributed = [], paid = [];
  const t = pkoTable('pko-winner-gone');
  t.hooks = { onUnattributedBounty: (_table, info) => unattributed.push(info), onBounty: (_table, award) => paid.push(award) };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'Other', bounty: 500 }, 0, 20_000);
  t.sit({ id: 2, nick: 'Busted', bounty: 750 }, 1, 0);
  t.bountyPots = [];
  t.restoreKnockouts([{ id: 2, winners: [9] }]);
  t.payBounty(t.seatOf(2).player, 1);
  assert.deepEqual(paid, []);
  assert.deepEqual(unattributed, [{ bustedId: 2, head: 750 }]);
});

test('only formats that can be settled again without paying twice save the winners of a knockout', () => {
  const settled = [];
  const cases = {
    'an older format': { payoutCurve: 'standard', legacyBounties: true },
    'a Mystery tier drawn at random each time': { mode: 'MYSTERY', progressiveBounty: false },
  };
  for (const [why, tournament] of Object.entries(cases)) {
    const t = pkoTable('not-saved', tournament);
    t.hooks = { onBounty: (_table, award) => settled.push(award), onUnattributedBounty: () => {} };
    t.holdStart = true;
    t.sit({ id: 1, nick: 'Winner', bounty: 500 }, 0, 20_000);
    t.sit({ id: 2, nick: 'Busted', bounty: 500 }, 1, 0);
    t.seatOf(2).player.totalBet = 10_000;
    t.bountyPots = [{ eligible: [1, 2], winners: [{ id: 1, nick: 'Winner', invested: 10_000, amount: 20_000 }] }];
    assert.deepEqual(t.pendingKnockouts(), [], why);
    t.bountyPots = [];
    t.restoreKnockouts([{ id: 2, winners: [1] }]);
    t.payBounty(t.seatOf(2).player, 1);
    assert.deepEqual(settled, [], why);
  }
});

test('an Ocean KO drawn before a restart keeps its drawn total when it is settled again', () => {
  const paid = [];
  const t = pkoTable('ocean-kept-total', { bountyVariant: 'ocean_ko' });
  t.hooks = { onBounty: (_table, award) => paid.push({ amount: award.amount, shares: award.shares.map(share => [share.winnerId, share.amount, share.bountyAdd]) }),
    drawnBountyTotal: (_table, { bustedId }) => (bustedId === 2 ? 250 : null) };
  t.holdStart = true;
  t.sit({ id: 1, nick: 'Winner', bounty: 500 }, 0, 20_000);
  t.sit({ id: 2, nick: 'Busted', bounty: 500 }, 1, 0);
  t.bountyPots = [];
  t.restoreKnockouts([{ id: 2, winners: [1] }]);
  t.payBounty(t.seatOf(2).player, 1);
  assert.deepEqual(paid, [{ amount: 250, shares: [[1, 125, 125]] }], 'the 0.5x draw saved with the first payment, not a fresh draw');
  assert.equal(t.seatOf(1).player.bounty, 625);
});

test('a room saved before the post-hand tick carries its knockouts through a restore', () => {
  const make = () => harness({ id: 'pko-carry', seats: 6, tournament: { payoutCurve: 'gg', mode: 'BOUNTY', progressiveBounty: true, bounty: 500, startingStack: 10_000, baseSb: 50, baseBb: 100 } });
  const a = make();
  const tbl = a.room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Winner', bounty: 500 }, 0, 20_000);
  tbl.sit({ id: 2, nick: 'Busted', bounty: 750 }, 1, 0);
  tbl.seatOf(2).player.totalBet = 10_000;
  tbl.bountyPots = [{ eligible: [1, 2], winners: [{ id: 1, nick: 'Winner', invested: 10_000 }] }];
  const saved = JSON.parse(JSON.stringify(a.room.snapshot()));
  assert.deepEqual(saved.flights[0].knockouts, [{ id: 2, winners: [1] }]);

  const b = make();
  b.room.restore(saved);
  const restored = b.tables.get(b.room.flights[0].id);
  assert.deepEqual([...restored.restoredKnockouts], [[2, { winners: [1] }]]);
  // A second save before the tick must not lose them.
  assert.deepEqual(JSON.parse(JSON.stringify(b.room.snapshot())).flights[0].knockouts, [{ id: 2, winners: [1] }]);
});

test('a room carries the pot shares of a ledger-settled knockout through a restore, and the restored table pays it', () => {
  const settled = [];
  const make = () => harness({ id: 'funded-carry', seats: 6, tournament: { mode: 'BOUNTY', bounty: 50, startingStack: 10_000, baseSb: 50, baseBb: 100,
    settleBounty: (bustedId, winners) => { settled.push([bustedId, winners.map(w => [w.id, w.nick, w.amount])]); return []; } } });
  const a = make();
  const tbl = a.room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Winner' }, 0, 20_000);
  tbl.sit({ id: 2, nick: 'Busted' }, 1, 0);
  tbl.seatOf(2).player.totalBet = 10_000;
  tbl.bountyPots = [{ eligible: [1, 2], winners: [{ id: 1, nick: 'Winner', invested: 10_000, amount: 20_000 }] }];
  const saved = JSON.parse(JSON.stringify(a.room.snapshot()));
  assert.deepEqual(saved.flights[0].knockouts, [{ id: 2, winners: [1], amounts: [20_000] }]);

  const b = make();
  b.room.restore(saved);
  const restored = b.tables.get(b.room.flights[0].id);
  assert.deepEqual(JSON.parse(JSON.stringify(b.room.snapshot())).flights[0].knockouts, saved.flights[0].knockouts, 'a second save before the tick must not lose them');
  restored.payBounty(restored.seatOf(2).player, 1);
  assert.deepEqual(settled, [[2, [[1, 'Winner', 20_000]]]], 'settled in the ledger for the player who won it, weighted by the pot share');
});

test('unclaimed bounty money survives a snapshot and restore', () => {
  const make = () => harness({ id: 'unclaimed', seats: 6, tournament: { payoutCurve: 'gg', mode: 'BOUNTY', progressiveBounty: true, bounty: 500, startingStack: 10_000, baseSb: 50, baseBb: 100 } });
  const a = make();
  const tbl = a.room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 10_000); tbl.sit({ id: 2, nick: 'B' }, 1, 10_000);
  a.room.tournament.unclaimedBounty = 1250;
  const b = make();
  b.room.restore(JSON.parse(JSON.stringify(a.room.snapshot())));
  assert.equal(b.room.tournament.unclaimedBounty, 1250);
});

test('a finished room drops its flights once their tables close, so the event can recur', () => {
  const { room, tables } = harness({ id: 'done', seats: 6, tournament: { payoutCurve: 'gg', startingStack: 10_000, baseSb: 50, baseBb: 100 } });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Champion' }, 0, 20_000);
  room.winner = { id: 1, nick: 'Champion' };
  room.sweep();
  assert.equal(room.flights.length, 1, 'the results table is still on show');
  tables.delete(tbl.cfg.id); // the last player left and the table closed
  room.sweep();
  assert.equal(room.flights.length, 0);
});

test('the two final-table deal mechanisms are mutually exclusive', () => {
  const make = (tournament = {}) => {
    const h = harness({ id: 'deal-exclusive', seats: 6, tournament: { prizePool: 10_000, entrants: 10, startingStack: 10_000, baseSb: 50, baseBb: 100,
      registrationClosesAt: Date.now() - 1000, ...tournament } });
    const tbl = h.room.ensureFlight(1);
    tbl.holdStart = true;
    tbl.sit({ id: 1, nick: 'A' }, 0, 60_000); tbl.sit({ id: 2, nick: 'B' }, 1, 40_000);
    tbl.handNo = 5;
    return h.room;
  };
  // A GG event never offers the table-vote deal.
  assert.equal(make({ payoutCurve: 'gg' }).canOfferDeal(1), false);
  // Once the controls deal is engaged, the table-vote deal cannot start.
  const a = make();
  assert.equal(a.toggleDealOptIn(1, true).ok, true);
  assert.equal(a.mttDealEngaged(), true);
  assert.equal(a.requestDeal(1).ok, false);
  // Once a table-vote deal exists, the controls deal cannot start or be answered.
  const b = make();
  b.deal = { id: 'x', status: 'made', shares: [{ id: 1, amount: 6000 }, { id: 2, amount: 4000 }], accepted: [1, 2] };
  assert.equal(b.toggleDealOptIn(1, true).ok, false);
  assert.equal(b.respondDeal(1, true).ok, false);
});

test('a Final Phase with a single qualifier crowns that player instead of waiting for a hand', () => {
  const { room, events } = harness({
    id: 'final-lone', seats: 8,
    tournament: { payoutCurve: 'gg', phaseType: 'final', phaseGroup: 'wk', prizePool: 50_000, entrants: 1, startingStack: 25_000, baseSb: 50, baseBb: 100 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 7, nick: 'OnlyQualifier' }, 0, 150_000);
  room.sweep();
  assert.equal(room.winner?.id, 7);
  assert.equal(events.winners.length, 1);
  assert.equal(events.winners[0].playerId, 7);
});

test('an ordinary event with one seated player and no hand dealt is not crowned', () => {
  const { room } = harness({ id: 'lone-ordinary', seats: 6, tournament: { payoutCurve: 'gg', prizePool: 5000, startingStack: 10_000, baseSb: 50, baseBb: 100 } });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'Early' }, 0, 10_000);
  room.sweep();
  assert.equal(room.winner, null);
});

test('a deal cannot open while a rebuy or the add-on can still change the pool', () => {
  const { room } = harness({
    id: 'deal-reloads', seats: 6,
    tournament: { payoutCurve: 'gg', prizePool: 10_000, entrants: 10, startingStack: 10_000, baseSb: 50, baseBb: 100,
      registrationClosesAt: Date.now() - 1000, rebuyMax: -1, rebuyUntilLevel: 6, addonChips: 20_000, level: 3 },
  });
  const tbl = room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 60_000); tbl.sit({ id: 2, nick: 'B' }, 1, 40_000);
  assert.equal(room.reloadsStillOpen(), true, 'the rebuy period is open');
  assert.equal(room.toggleDealOptIn(1, true).ok, false);
  room.tournament.level = 7;
  assert.equal(room.reloadsStillOpen(), true, 'the add-on has not been offered yet');
  assert.equal(room.toggleDealOptIn(1, true).ok, false);
  room.tournament.addonBreakClosed = true;
  assert.equal(room.reloadsStillOpen(), false);
  assert.equal(room.dealLocksPool(), false);
  assert.equal(room.toggleDealOptIn(1, true).ok, true);
  assert.equal(room.toggleDealOptIn(2, true).ok, true);
  assert.equal(room.dealLocksPool(), true, 'an open proposal locks the pool against further purchases');
});

test('a closed add-on break stays closed after a snapshot and restore', () => {
  const make = () => harness({ id: 'addon-closed', seats: 6, tournament: { payoutCurve: 'gg', addonChips: 20_000, rebuyMax: -1, rebuyUntilLevel: 6,
    break_every_min: 60, break_len_min: 5, break_sync_min: 55, level: 8, startingStack: 10_000, baseSb: 50, baseBb: 100 } });
  const a = make();
  const tbl = a.room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 10_000); tbl.sit({ id: 2, nick: 'B' }, 1, 10_000);
  a.room.tournament.addonBreakClosed = true;
  const b = make();
  b.room.restore(JSON.parse(JSON.stringify(a.room.snapshot())));
  assert.equal(b.room.tournament.addonBreakClosed, true);
  b.room.syncLifecycle(Date.UTC(2026, 11, 2, 15, 56, 0)); // the next hourly break
  assert.notEqual(b.room.tournament.addonOpen, true, 'the add-on is not offered a second time');
});

test('an add-on break that ends while the server is down is closed after the restore', () => {
  const make = () => harness({ id: 'addon-crossed', seats: 6, tournament: { payoutCurve: 'gg', addonChips: 20_000, rebuyMax: -1, rebuyUntilLevel: 6,
    break_every_min: 60, break_len_min: 5, break_sync_min: 55, level: 8, startingStack: 10_000, baseSb: 50, baseBb: 100 } });
  const a = make();
  const tbl = a.room.ensureFlight(1);
  tbl.holdStart = true;
  tbl.sit({ id: 1, nick: 'A' }, 0, 10_000); tbl.sit({ id: 2, nick: 'B' }, 1, 10_000);
  a.room.syncLifecycle(Date.UTC(2026, 11, 2, 14, 56, 0)); // inside the add-on break
  assert.equal(a.room.tournament.addonOpen, true);
  const b = make();
  b.room.restore(JSON.parse(JSON.stringify(a.room.snapshot())));
  b.room.syncLifecycle(Date.UTC(2026, 11, 2, 15, 1, 0)); // restored after that break ended
  assert.equal(b.room.tournament.addonBreakClosed, true);
  b.room.syncLifecycle(Date.UTC(2026, 11, 2, 15, 56, 0)); // the next hourly break
  assert.notEqual(b.room.tournament.addonOpen, true, 'the add-on is not offered a second time');
});

test('saved Go hand distinguishes the returned ante layer from contested chips', () => {
  const t = new PokerTable({ id:'go-history', name:'Go', game:'holdem', sb:50, bb:100, seats:2 });
  t.holdStart = true;
  t.sit({id:136,nick:'Deep'},0,60999);
  t.sit({id:409,nick:'Short'},1,1);
  for (const [i,n] of [25,1].entries()) {
    const p=t.seats[i].player;
    p.stack-=n; p.totalBet=n; p.inHand=true; p.folded=false; p.winAmount=0;
  }
  t.pot=26;
  const [pot]=t.settlementPots();
  assert.equal(pot.amount,2);
  const deep=t.seats[0].player;
  deep.stack+=pot.amount; deep.winAmount=pot.amount;
  let hand;
  t.hooks.onHandSave=h=>{hand=h;};
  t.saveHand({pot:pot.amount});
  assert.deepEqual(hand.players.map(p=>[p.id,p.stack,p.totalBet,p.returned||0,p.win]),
    [[136,61000,1,24,2],[409,0,1,0,0]]);
});

test('hand-for-hand counts hands already in progress on the first synchronized round', () => {
  for (const reason of ['bubble', 'final_table']) {
    const { room } = harness({ seats: 3, tournament: {
      payoutCurve: 'gg', prizePool: 60_000, entrants: reason === 'bubble' ? 10 : 60,
      handForHandEnabled: true, featuredFinalTable: reason === 'final_table',
      registrationClosesAt: Date.now() - 1000, startingStack: 10_000,
    } });
    const [fast, slow] = [1, 2].map(index => {
      const table = room.ensureFlight(index);
      table.holdStart = true;
      for (const seat of [0, 1]) {
        const id = index * 2 + seat;
        table.sit({ id, nick: 'P' + id }, seat, 10_000);
      }
      table.street = 'preflop';
      return table;
    });
    room.syncLifecycle();
    assert.equal(room.tournament.handForHandReason, reason);
    fast.street = 'ended';
    room.syncLifecycle();
    assert.equal(room.canStartHand(fast), false, 'no second deal while the first round is live');
    slow.street = 'ended';
    assert.equal(room.canStartHand(fast), true);
    assert.equal(room.canStartHand(fast), false);
    assert.equal(room.canStartHand(slow), true);
  }
});
