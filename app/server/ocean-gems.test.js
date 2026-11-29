// GEMs exactly as GGPoker Ocean Rewards, with Play Money: 100 GEM per 1 Play Money of rake (1 per cent),
// times the rank's GEM multiplier; the GEM Store sells Play Money vouchers at GGPoker's GEM prices.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OCEAN_LADDER, oceanTierFor, GEM_VOUCHERS } from './ocean-tiers.js';
import { oceanGems } from './ocean-progress.js';
import { OCEAN_TIERS } from '../src/lib/oceanRank.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the ladder matches GGPoker: points, GEM multiplier and cashback per rank', () => {
  assert.deepEqual(OCEAN_LADDER.map((t) => [t.name, t.min, t.gems, t.cashback]), [
    ['Fish', 0, 1.5, 16], ['Shrimp', 10_000, 2, 25], ['Crab', 50_000, 2.5, 30], ['Turtle', 200_000, 3, 40],
    ['Octopus', 750_000, 3.5, 50], ['Dolphin', 2_000_000, 4, 60], ['Whale', 5_000_000, 4.5, 70], ['Shark', 10_000_000, 5, 80],
  ]);
  assert.ok(Object.isFrozen(OCEAN_LADDER));
});

test('the app and the server use the same ladder', () => {
  assert.deepEqual(OCEAN_TIERS.map((t) => [t.name, t.min, t.gems, t.cashback]), OCEAN_LADDER.map((t) => [t.name, t.min, t.gems, t.cashback]));
});

test('GEMs per hand are the hand\'s Ocean Points times the player\'s rank multiplier', () => {
  assert.equal(oceanTierFor(0).name, 'Fish');
  assert.equal(oceanTierFor(62_500).name, 'Crab');
  assert.equal(oceanGems(30, 0), 45, 'Fish x1.5');
  assert.equal(oceanGems(30, 62_500), 75, 'Crab x2.5');
  assert.equal(oceanGems(31, 12_000_000), 155, 'Shark x5');
  assert.equal(oceanGems(0, 62_500), 0);
  assert.equal(oceanGems(3, 0), 4, 'rounds down');
});

test('the GEM Store sells only Play Money vouchers at GGPoker GEM prices, credited to Play Money', () => {
  assert.deepEqual(GEM_VOUCHERS.map((v) => [v.playMoney, v.cost]), [
    [5, 5_000], [10, 9_500], [25, 23_000], [50, 45_500], [100, 90_000], [250, 220_000], [500, 420_000],
    [1_000, 800_000], [2_500, 1_950_000], [5_000, 3_800_000], [10_000, 7_500_000], [25_000, 18_000_000],
    [50_000, 33_000_000], [100_000, 62_000_000],
  ]);
  for (const v of GEM_VOUCHERS) {
    assert.equal(v.kind, 'USD', 'credited to the Play Money wallet (balance, in cents)');
    assert.equal(v.amount, v.playMoney * 100);
    assert.doesNotMatch(v.name, /\$/);
  }
});

test('the server credits GEMs per hand and the store uses the vouchers and Ocean Points', () => {
  const src = fs.readFileSync(path.join(root, 'server/index.js'), 'utf8');
  const fn = src.slice(src.indexOf('function rewardHandPlayed'), src.indexOf('function rewardHandPlayed') + 1400);
  assert.match(fn, /oceanGems\(ocean,/);
  assert.match(fn, /gems = gems \+ \?/);
  assert.doesNotMatch(src, /const OCEAN_ITEMS = \[/);
  assert.doesNotMatch(src, /\$25 Play Bonus|\$50 Play Bonus/);
  assert.match(src, /oceanTierFor\(u\.ocean_points/);
});

test('every rank screen shows the GEM multiplier and cashback', () => {
  const cards = fs.readFileSync(path.join(root, 'src/components/ocean/OceanTierCards.tsx'), 'utf8');
  assert.match(cards, /t\.gems/);
  assert.match(cards, /t\.cashback/);
  const level = fs.readFileSync(path.join(root, 'src/components/rewards/OceanLevel.tsx'), 'utf8');
  assert.match(level, /Cashback/);
  const store = fs.readFileSync(path.join(root, 'src/components/ocean/GemStore.tsx'), 'utf8');
  assert.match(store, /api\.ocean\(\)/);
  assert.match(store, /api\.buyOcean\(/);
});
