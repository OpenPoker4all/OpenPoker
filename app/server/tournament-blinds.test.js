import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TOURNAMENT_LEVEL, clampTournamentLevel, tournamentLevelBlinds } from './tournament-blinds.js';
import { PokerTable } from './table.js';

const descriptor = (extra = {}) => ({ baseSb: 100, baseBb: 200, level: 1, levelStartedAt: Date.now(), blindEvery: 10, ...extra });

function tournamentTable(tournament, ante = 25) {
  return new PokerTable({
    id: 'trn-blinds', name: 'Blinds', game: 'holdem', sb: 100, bb: 200, ante, seats: 6,
    min_buyin: 10_000, max_buyin: 10_000, tournament,
  });
}

test('antes keep the base ante-to-big-blind ratio at every level', () => {
  const base = { baseSb: 100, baseBb: 200, baseAnte: 25 };
  assert.deepEqual(tournamentLevelBlinds(base, 1), { sb: 100, bb: 200, ante: 25 });
  for (const level of [2, 3, 5, 8, 12]) {
    const { bb, ante } = tournamentLevelBlinds(base, level);
    assert.equal(ante, Math.round(bb / 8), `level ${level}: ante stays 1/8 of the big blind`);
  }
  assert.deepEqual(tournamentLevelBlinds(base, 3), { sb: 150, bb: 300, ante: 38 });
});

test('an event without a base ante never posts one', () => {
  assert.equal(tournamentLevelBlinds({ baseSb: 100, baseBb: 200 }, 9).ante, 0);
  assert.equal(tournamentLevelBlinds({ baseSb: 100, baseBb: 200, baseAnte: 0 }, 9).ante, 0);
});

test('blinds stop rising at the level cap and stay safe integers', () => {
  const base = { baseSb: 100, baseBb: 200, baseAnte: 25 };
  const capped = tournamentLevelBlinds(base, MAX_TOURNAMENT_LEVEL);
  assert.deepEqual(tournamentLevelBlinds(base, MAX_TOURNAMENT_LEVEL + 50), capped);
  assert.deepEqual(tournamentLevelBlinds(base, 1e9), capped);
  for (const v of Object.values(capped)) assert.ok(Number.isSafeInteger(v));
  assert.equal(clampTournamentLevel(MAX_TOURNAMENT_LEVEL + 3), MAX_TOURNAMENT_LEVEL);
  assert.equal(clampTournamentLevel(0), 1);
  assert.equal(clampTournamentLevel('junk'), 1);
});

test('a tournament table scales its ante when the level rises', () => {
  const tournament = descriptor();
  const table = tournamentTable(tournament);
  assert.equal(table.ante, 25);
  assert.equal(tournament.baseAnte, 25, 'the first flight records the base ante on the shared descriptor');
  tournament.level = 3;
  table.applyTournamentLevel();
  assert.deepEqual({ sb: table.sb, bb: table.bb, ante: table.ante }, { sb: 150, bb: 300, ante: 38 });
});

test('a flight opened at a later level starts with the scaled ante', () => {
  const table = tournamentTable(descriptor({ level: 5, baseAnte: 25 }));
  assert.deepEqual(
    { sb: table.sb, bb: table.bb, ante: table.ante },
    tournamentLevelBlinds({ baseSb: 100, baseBb: 200, baseAnte: 25 }, 5),
  );
});

test('the blind clock never pushes the level past the cap', () => {
  const tournament = descriptor({ level: MAX_TOURNAMENT_LEVEL - 1, levelStartedAt: 1 });
  const table = tournamentTable(tournament);
  table.tick(1 + 10 * 60_000 * 40);
  assert.equal(tournament.level, MAX_TOURNAMENT_LEVEL);
  assert.deepEqual(
    { sb: table.sb, bb: table.bb, ante: table.ante },
    tournamentLevelBlinds(tournament, MAX_TOURNAMENT_LEVEL),
  );
});

test('a short BB pays its live blind first and the remaining ante goes to the main pot only', () => {
  const table = tournamentTable(descriptor({ anteMode: 'big-blind', level: 2 }));
  table.holdStart = true;
  table.button = -1;
  const bb = table.bb;
  for (const [seat, stack] of [10000, 10000, bb + 17].entries()) table.sit({ id: seat + 1, nick: 'P' + seat }, seat, stack);
  table.startHand();
  const short = table.seats[2].player;
  assert.equal(short.bet, bb);
  assert.equal(short.stack, 0);
  assert.equal(short.allIn, true);
  assert.deepEqual(table.livePots(), [17]);
  for (const { player } of table.seats.slice(0, 2)) table.commit(player, 2 * bb - player.bet);
  assert.deepEqual(table.settlementPots(), [
    { amount: 3 * bb + 17, eligible: [1, 2, 3] },
    { amount: 2 * bb, eligible: [1, 2] },
  ]);
});

test('all flights stop dealing during a scheduled break and resume on the paused clock', () => {
  const start = Date.now() - 56 * 60000;
  const d = descriptor({ breakAnchor: start, break_every_min: 60, break_len_min: 5, levelStartedAt: start });
  for (const table of [tournamentTable(d), tournamentTable(d)]) {
    table.sit({ id: 1, nick: 'A' }, 0, 10000);
    table.sit({ id: 2, nick: 'B' }, 1, 10000);
    assert.equal(table.handNo, 0);
    table.tick(start + 60 * 60000);
    assert.equal(table.handNo, 1);
    assert.equal(d.level, 6);
  }
  assert.ok(tournamentLevelBlinds(d, 21).bb > tournamentLevelBlinds(d, 20).bb);
});

test('the first scheduled break after rebuys is the add-on window for both flights', () => {
  const start = Date.now() - 55 * 60000;
  const d = descriptor({ breakAnchor: start, break_every_min: 60, break_len_min: 5, levelStartedAt: start,
    blindEvery: 11, rebuy_until_level: 5, addon_chips: 100 });
  for (const table of [tournamentTable(d), tournamentTable(d)]) {
    table.startHand(start + 55 * 60000);
    assert.equal(d.addonBreakUntil, start + 60 * 60000);
    assert.equal(table.nextHandAt, d.addonBreakUntil);
  }
});

test('covering the BB live wager suffices to win the bounty even if the BB paid the table ante', () => {
  // Funded events settle through settleBounty; the fixed-award path is the legacy escrow contract.
  const table = tournamentTable(descriptor({ bounty: 80, mode: 'BOUNTY', legacyBounties: true }));
  table.bbAnte = { id: 2, amount: 70 };
  table.bountyPots = [{ eligible: [1, 2], winners: [{ id: 1, nick: 'A', invested: 100 }] }];
  table.bountyAwards = new Map();
  table.payBounty({ id: 2, nick: 'B', totalBet: 170 }, 1);
  assert.equal(table.bountyAwards.get(2).shares[0].amount, 80);
});

test('a funded bounty passes the BB who covered the live wager to settleBounty', () => {
  const settled = [];
  const settleBounty = (bustedId, winners) => { settled.push({ bustedId, winners: winners.map(w => w.id) }); return []; };
  const table = tournamentTable(descriptor({ bounty: 80, mode: 'BOUNTY', settleBounty }));
  table.bbAnte = { id: 2, amount: 70 };
  table.bountyPots = [{ eligible: [1, 2], winners: [{ id: 1, nick: 'A', invested: 100 }] }];
  table.bountyAwards = new Map();
  table.payBounty({ id: 2, nick: 'B', totalBet: 170 }, 1);
  assert.deepEqual(settled, [{ bustedId: 2, winners: [1] }]);
});
