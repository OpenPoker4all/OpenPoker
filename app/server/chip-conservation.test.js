// Exhaustive chip-conservation checks for the pure prize and bounty maths.
// Every function below runs on every input in a bounded range (not samples),
// so within those bounds "no chip is created or lost" is checked completely.
import test from 'node:test';
import assert from 'node:assert/strict';
import { progressivePayout } from './progressive-bounty.js';
import { flipGoPrizes, skippedFlipPrizes } from './flip-go-prizes.js';
import { mysteryBattleAwards } from './mystery-battle-settlement.js';

const MAX_BOUNTY = 2000;
const MAX_SPLIT_WINNERS = 12;
const MAX_FIELD = 80;
const MAX_POOL = 1500;
const KO_PLAYERS = 4;
const KO_START_BOUNTIES = [0, 1, 2, 3, 7, 10];

const sum = (values) => values.reduce((total, n) => total + n, 0);
const isChip = (n) => Number.isSafeInteger(n) && n >= 0;

function assertFairSplit(shares, total, label) {
  assert.equal(sum(shares), total, `${label}: shares must add up to ${total}`);
  assert.ok(shares.every(isChip), `${label}: every share is a whole, non-negative chip`);
  assert.ok(Math.max(...shares) - Math.min(...shares) <= 1, `${label}: shares differ by at most one chip`);
}

test('PKO payout conserves every chip for every bounty and winner count', () => {
  for (let amount = 0; amount <= MAX_BOUNTY; amount++) {
    for (let winners = 1; winners <= MAX_SPLIT_WINNERS; winners++) {
      const p = progressivePayout(amount, winners);
      const label = `bounty ${amount}, ${winners} winner(s)`;
      assert.equal(p.cashAmount + p.carryAmount, amount, `${label}: cash + carry`);
      assert.ok(p.carryAmount - p.cashAmount <= 1 && p.carryAmount >= p.cashAmount, `${label}: half each, odd chip carried`);
      assert.equal(p.cashShares.length, winners, label);
      assertFairSplit(p.cashShares, p.cashAmount, `${label} cash`);
      assertFairSplit(p.bountyAdds, p.carryAmount, `${label} carry`);
    }
  }
});

// A small PKO tournament as a state machine. State: each live player's bounty
// plus the cash already paid. Step: one live player is knocked out by any
// non-empty set of the other live players. Every reachable state is visited.
function nonEmptySubsets(items) {
  const out = [];
  for (let mask = 1; mask < 1 << items.length; mask++) out.push(items.filter((_, i) => mask & (1 << i)));
  return out;
}

function knockOut(state, loser, winners) {
  const p = progressivePayout(state.bounties[loser], winners.length);
  const bounties = state.bounties.map((b, i) => {
    if (i === loser) return null;
    const slot = winners.indexOf(i);
    return slot === -1 ? b : b + p.bountyAdds[slot];
  });
  return { bounties, cashPaid: state.cashPaid + sum(p.cashShares) };
}

test('PKO knockouts never create or lose chips in any reachable tournament state', () => {
  let visited = 0;
  for (const a of KO_START_BOUNTIES) for (const b of KO_START_BOUNTIES) for (const c of KO_START_BOUNTIES) for (const d of KO_START_BOUNTIES) {
    const start = { bounties: [a, b, c, d].slice(0, KO_PLAYERS), cashPaid: 0 };
    const total = sum(start.bounties);
    const seen = new Set();
    const queue = [start];
    while (queue.length) {
      const state = queue.pop();
      const key = JSON.stringify(state);
      if (seen.has(key)) continue;
      seen.add(key);
      visited++;
      const live = state.bounties.flatMap((v, i) => (v === null ? [] : [i]));
      const liveBounties = live.map((i) => state.bounties[i]);
      assert.ok(liveBounties.every(isChip), `${key}: bounties stay whole chips`);
      assert.equal(sum(liveBounties) + state.cashPaid, total, `${key}: live bounties + cash paid = starting bounties`);
      if (live.length === 1) continue;
      for (const loser of live) {
        for (const winners of nonEmptySubsets(live.filter((i) => i !== loser))) queue.push(knockOut(state, loser, winners));
      }
    }
  }
  assert.ok(visited > 10_000, `explored ${visited} states`);
});

test('Flip Go prizes always pay out exactly the pool, best place first', () => {
  for (let field = 1; field <= MAX_FIELD; field++) {
    for (let pool = 0; pool <= MAX_POOL; pool++) {
      for (const legacy of [false, true]) {
        const prizes = flipGoPrizes(pool, field, legacy);
        const amounts = prizes.map((p) => p.amount);
        const label = `pool ${pool}, field ${field}${legacy ? ', legacy' : ''}`;
        assert.equal(sum(amounts), pool, `${label}: prizes add up to the pool`);
        assert.ok(amounts.every(isChip), `${label}: whole, non-negative chips`);
        assert.deepEqual(prizes.map((p) => p.place), amounts.map((_, i) => i + 1), `${label}: places 1..n`);
        for (let i = 1; i < amounts.length; i++) assert.ok(amounts[i - 1] >= amounts[i], `${label}: place ${i} >= place ${i + 1}`);
      }
    }
  }
});

test('Flip Go exact observed pools still pay out exactly the pool', () => {
  for (const [field, pool] of [[44, 5720], [14, 5000], [15, 101745], [5, 40000]]) {
    assert.equal(sum(flipGoPrizes(pool, field).map((p) => p.amount)), pool, `pool ${pool}, field ${field}`);
  }
});

test('a skipped Flip pays exactly the pool as 50/30/20 for every pool', () => {
  for (let pool = 0; pool <= 50_000; pool++) {
    const [first, second, third] = skippedFlipPrizes(pool).map((p) => p.amount);
    assert.equal(first + second + third, pool, `pool ${pool}`);
    assert.ok(first >= second && second >= third && isChip(third), `pool ${pool}: 50 >= 30 >= 20`);
  }
});

test('a Mystery Battle envelope is split among its winners without losing a chip', () => {
  for (let amount = 1; amount <= 500; amount++) {
    for (let count = 1; count <= 8; count++) {
      const winners = Array.from({ length: count }, (_, i) => ({ id: `w${i}`, invested: 100 }));
      const [award] = mysteryBattleAwards('final', [{ id: 'out', totalBet: 50 }], [{ eligible: ['out'], winners }], () => amount);
      assertFairSplit(award.shares.map((s) => s.amount), amount, `envelope ${amount}, ${count} winner(s)`);
    }
  }
});
