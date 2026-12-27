import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';
import { TournamentRoom } from './tournament-room.js';
import { oceanKoSettle, OCEAN_KO_TIERS } from './gg-tournament-rules.js';

const BOUNTY_PART = 50;

/** A small deterministic generator, so every simulated run can be replayed. */
function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * One Ocean KO event: every entry (re-entries included) funds a head of the bounty part. Each
 * knockout draws a multiplier; the champion collects their own head plus what the pool kept.
 */
function simulate({ entries, multiplierRng, pickRng = multiplierRng }) {
  const pool = entries * BOUNTY_PART;
  let heads = Array.from({ length: entries }, () => BOUNTY_PART);
  let reserve = 0;
  let cashPaid = 0;
  let maxOverdraw = 0;
  while (heads.length > 1) {
    const bustedIndex = Math.floor(pickRng() * heads.length);
    const others = heads.map((_, i) => i).filter(i => i !== bustedIndex);
    const winnersCount = Math.min(others.length, pickRng() < 0.2 ? 2 : 1);
    const winners = others.slice(0, winnersCount);
    const remainingUnpaid = pool - cashPaid;
    const ko = oceanKoSettle({ head: heads[bustedIndex], reserve, winnersCount, rng: multiplierRng });
    const cash = ko.cashShares.reduce((a, b) => a + b, 0);
    maxOverdraw = Math.max(maxOverdraw, cash - remainingUnpaid);
    assert.ok(Number.isInteger(ko.amount) && ko.amount >= 0);
    assert.equal(ko.cashAmount + ko.carryAmount, ko.amount);
    cashPaid += cash;
    reserve = ko.reserve;
    heads = heads.map((h, i) => (winners.includes(i) ? h + ko.bountyAdds[winners.indexOf(i)] : h))
      .filter((_, i) => i !== bustedIndex);
  }
  const champion = heads[0] + reserve;
  return { pool, cashPaid, champion, total: cashPaid + champion, maxOverdraw, reserve };
}

test('Ocean KO bounty payouts sum exactly to the funded bounty pool over seeded runs', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const entries = 6 + (seed % 20); // re-entries are simply more funded heads
    const run = simulate({ entries, multiplierRng: seededRng(seed) });
    assert.equal(run.total, run.pool, `seed ${seed}: paid ${run.total} vs pool ${run.pool}`);
    assert.ok(run.maxOverdraw <= 0, `seed ${seed}: a knockout paid beyond the unpaid pool`);
    assert.ok(run.champion >= 0 && run.reserve >= 0);
  }
});

test('Ocean KO never pays more than the pool when every draw is the top multiplier', () => {
  const top = () => 0.999999; // last tier: 400x
  assert.equal(oceanKoSettle({ head: 50, reserve: 0, rng: top }).amount, 50, 'capped at the head plus the reserve');
  for (const entries of [2, 7, 13, 30]) {
    const run = simulate({ entries, multiplierRng: top, pickRng: seededRng(entries) });
    assert.equal(run.total, run.pool);
    assert.ok(run.cashPaid <= run.pool);
  }
});

test('Ocean KO pays the whole pool when every draw is the lowest multiplier', () => {
  const low = () => 0; // first tier: 0.4x
  assert.equal(OCEAN_KO_TIERS[0].mult, 0.4);
  const ko = oceanKoSettle({ head: 50, reserve: 0, rng: low });
  assert.deepEqual([ko.amount, ko.reserve, ko.multiplier], [20, 30, 0.4]);
  for (const entries of [2, 9, 26]) {
    const run = simulate({ entries, multiplierRng: low, pickRng: seededRng(entries) });
    assert.equal(run.total, run.pool, 'the champion collects what the low draws left in the pool');
  }
});

test('a high draw spends the reserve that low draws left behind', () => {
  const ko = oceanKoSettle({ head: 50, reserve: 200, rng: () => 0.999999 });
  assert.equal(ko.amount, 250);
  assert.equal(ko.reserve, 0);
  assert.equal(ko.multiplier, 5);
});

test('a replayed knockout keeps its saved drawn total and books the same reserve change', () => {
  const ko = oceanKoSettle({ head: 500, reserve: 100, drawnTotal: 250, winnersCount: 2 });
  assert.deepEqual([ko.amount, ko.reserve, ko.cashShares, ko.bountyAdds], [250, 350, [63, 62], [63, 62]]);
});

const oceanTable = (tournament) => new PokerTable({
  id: 'ocean-pool', name: 'Ocean', game: 'holdem', sb: 50, bb: 100, ante: 0, seats: 6, min_buyin: 10_000, max_buyin: 10_000,
  tournament: { payoutCurve: 'gg', mode: 'BOUNTY', progressiveBounty: true, bountyVariant: 'ocean_ko', bounty: 500,
    startingStack: 10_000, level: 1, baseSb: 50, baseBb: 100, ...tournament },
});

test('a table knockout never pays more than the head plus the pooled reserve and books the difference', () => {
  for (let run = 0; run < 60; run += 1) {
    const tournament = { oceanKoReserve: 0 };
    const t = oceanTable(tournament);
    const paid = [];
    t.hooks = { onBounty: (_table, award) => paid.push(award) };
    t.holdStart = true;
    t.sit({ id: 1, nick: 'Winner', bounty: 500 }, 0, 20_000);
    t.sit({ id: 2, nick: 'Busted', bounty: 500 }, 1, 0);
    t.bountyPots = [];
    t.restoreKnockouts([{ id: 2, winners: [1] }]);
    t.payBounty(t.seatOf(2).player, 1);
    assert.equal(paid.length, 1);
    assert.ok(paid[0].amount <= 500, `run ${run}: paid ${paid[0].amount} from a 500 head with no reserve`);
    assert.equal(t.tournament.oceanKoReserve, 500 - paid[0].amount);
    assert.equal(t.seatOf(1).player.bounty, 500 + paid[0].carryAmount);
  }
});

test('the champion collects the pooled reserve as part of their own bounty', () => {
  const t = oceanTable({ oceanKoReserve: 340 });
  t.holdStart = true;
  t.sit({ id: 1, nick: 'Champ', bounty: 760 }, 0, 20_000);
  assert.equal(t.claimOceanKoReserve(t.seatOf(1).player), 340);
  assert.equal(t.seatOf(1).player.bounty, 1100);
  assert.equal(t.tournament.oceanKoReserve, 0);
  assert.equal(t.claimOceanKoReserve(t.seatOf(1).player), 0, 'claimed once');
});

test('the Ocean KO reserve survives a room snapshot and restore', () => {
  const ops = { table: () => null, createTable: () => null, closeTable: () => {}, broadcast: () => {} };
  const a = new TournamentRoom({ id: 'ocean-snap', seats: 6, tournament: { bountyVariant: 'ocean_ko', oceanKoReserve: 1234 }, ops });
  const saved = JSON.parse(JSON.stringify(a.snapshot()));
  assert.equal(saved.oceanKoReserve, 1234);
  const b = new TournamentRoom({ id: 'ocean-snap', seats: 6, tournament: { bountyVariant: 'ocean_ko' }, ops });
  b.restore(saved);
  assert.equal(b.tournament.oceanKoReserve, 1234);
});

test('a knockout whose payment failed cannot spend reserve another table paid out meanwhile', () => {
  let overdrawingDraws = 0;
  for (let run = 0; run < 400 && overdrawingDraws < 5; run += 1) {
    const t = oceanTable({ bounty: 50, oceanKoReserve: 300 });
    let fail = true;
    const paid = [];
    t.hooks = { onBounty: (_table, award) => { if (fail) throw new Error('ledger busy'); paid.push(award); } };
    t.holdStart = true;
    t.sit({ id: 1, nick: 'Winner', bounty: 50 }, 0, 20_000);
    t.sit({ id: 2, nick: 'Busted', bounty: 50 }, 1, 0);
    t.bountyPots = [];
    t.restoreKnockouts([{ id: 2, winners: [1] }]);
    assert.throws(() => t.payBounty(t.seatOf(2).player, 1), /ledger busy/);
    if (t.bountyAwards.get(2).amount > 50) overdrawingDraws += 1;
    // Unpaid, the knockout holds none of the reserve: another table of the event pays it all out.
    assert.equal(t.tournament.oceanKoReserve, 300, 'a failed payment gives back what it took from the reserve');
    t.tournament.oceanKoReserve = 0;
    fail = false;
    t.payBounty(t.seatOf(2).player, 1);
    assert.equal(paid.length, 1);
    assert.ok(t.tournament.oceanKoReserve >= 0, `run ${run}: reserve went negative (${t.tournament.oceanKoReserve})`);
    assert.ok(paid[0].amount <= 50, `run ${run}: paid ${paid[0].amount} with only the 50 head left to fund it`);
    assert.equal(paid[0].cashAmount + paid[0].carryAmount + t.tournament.oceanKoReserve, 50);
  }
  assert.ok(overdrawingDraws > 0, 'no run drew above the head, so the race was never exercised');
});
