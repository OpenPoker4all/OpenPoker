import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentRoom } from './tournament-room.js';
import { PokerTable } from './table.js';

function battleHarness(id) {
  const tables = new Map();
  const savedHands = [];
  let room;
  const tournament = { mysteryBattle: true, mysteryBattleStartedAt: 0, prizePool: 900 };
  const ops = {
    table: tableId => tables.get(tableId) || null,
    createTable: ({ tableId, seats }) => {
      const table = new PokerTable({
        id: tableId, name: 'Restart Battle', game: 'rush', seats,
        sb: 5, bb: 10, ante: 0, min_buyin: 1, max_buyin: 10000,
        tournamentId: id, tournament, rakePercent: 0, botSpeed: 1,
      }, {
        canStartHand: candidate => room.canStartHand(candidate),
        onHandSave: hand => savedHands.push(hand),
      });
      tables.set(tableId, table);
      return table;
    },
    broadcast: () => {},
  };
  room = new TournamentRoom({ id, seats: 5, maxTables: 6, tournament, ops });
  return { room, tables, savedHands };
}

function snapshotFlight(event, index, count, stackOffset = 0) {
  const id = index === 1 ? `tourney-${event}` : `tourney-${event}-${index - 1}`;
  return {
    id, index, button: -1, handStartStack: {},
    players: Array.from({ length: count }, (_, seat) => ({
      id: index * 100 + seat, nick: `Bot ${index}-${seat}`, seat,
      stack: 1000 + (index === 5 && seat === 7 ? stackOffset : 0),
      isBot: true, scheduleBot: true, away: false, sittingOut: false,
    })),
  };
}

test('a persisted Mystery Battle shootout retains its field and completes a hand after restart', () => {
  const { room, tables, savedHands } = battleHarness('restart-battle');
  const flights = [1, 2, 2, 3, 8].map((count, offset) => snapshotFlight('restart-battle', offset + 1, count, 2000));
  const shootoutTable = flights.at(-1).id;

  assert.equal(room.restore({
    version: 1, savedAt: 1, level: 1, levelStartedAt: 1,
    finished: [], finalTable: false, winner: null, shootoutTable, flights,
  }, 2), true);

  const shootout = tables.get(shootoutTable);
  assert.equal(room.alivePlayers().length, 16, 'all persisted contenders survive restart');
  const chips = [...tables.values()].flatMap(table => table.occupiedSeats())
    .reduce((sum, seat) => sum + seat.player.stack + seat.player.totalBet, 0);
  assert.equal(chips, 18000, 'all tournament chips survive restart and forced posts');
  assert.equal(shootout.cfg.seats, 8, 'the dynamic shootout capacity survives restart');
  assert.equal(shootout.handNo, 1, 'the persisted shootout resumes dealing');
  assert.ok([...tables.values()].filter(table => table !== shootout).every(table => table.handNo === 0),
    'ordinary Rush flights stay gated during the shootout');

  for (let step = 0; step < 100 && savedHands.length === 0; step += 1) {
    room.battleCutoff();
    shootout.tick(Date.now() + 60_000 + step * 60_000);
  }
  assert.equal(savedHands.length, 1, 'the restored real table reaches persisted hand settlement');
  assert.equal(savedHands[0].tableId, shootoutTable);
});

test('a fresh Mystery Battle field below eighteen remains gated', () => {
  const { room, tables } = battleHarness('fresh-battle');
  const players = Array.from({ length: 17 }, (_, index) => ({
    id: index + 1, nick: `Bot ${index + 1}`, isBot: true, scheduleBot: true,
  }));
  for (let index = 1; index <= 4; index += 1) {
    const table = room.ensureFlight(index);
    table.holdStart = true;
    for (const player of players.splice(0, Math.min(5, players.length))) table.sit(player, null, 1000);
    table.holdStart = false;
    table.maybeStart();
  }

  assert.equal(room.alivePlayers().length, 17);
  assert.ok([...tables.values()].every(table => table.handNo === 0), 'the initial eighteen-entry gate is unchanged');
});
