// Tapping a rank card opens that rank's conditions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OCEAN_TIERS, rankConditions } from '../src/lib/oceanRank.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const crab = OCEAN_TIERS[2];

test('a rank ahead says how many points and how much rake are still needed', () => {
  const c = rankConditions(crab, 30_000);
  assert.equal(c.status, 'ahead');
  assert.equal(c.points, 50_000);
  assert.equal(c.rakePlayMoney, 500);
  assert.equal(c.toGo, 20_000);
  assert.equal(c.pct, 60);
});

test('the player\'s own rank and ranks behind them read as reached', () => {
  assert.equal(rankConditions(crab, 62_500).status, 'current');
  assert.equal(rankConditions(OCEAN_TIERS[0], 62_500).status, 'reached');
  assert.equal(rankConditions(crab, 62_500).toGo, 0);
  assert.equal(rankConditions(crab, undefined).status, 'unknown');
});

test('rank cards are buttons that open a conditions dialog on both rank screens', () => {
  const cards = fs.readFileSync(path.join(root, 'src/components/ocean/OceanTierCards.tsx'), 'utf8');
  assert.match(cards, /<button/);
  assert.match(cards, /role="dialog"/);
  assert.match(cards, /aria-modal="true"/);
  assert.match(cards, /rankConditions\(/);
  assert.match(cards, /Escape/);
  const rewards = fs.readFileSync(path.join(root, 'src/pages/Rewards.tsx'), 'utf8');
  assert.match(rewards, /<OceanTierCards points=\{user\?\.ocean_points/);
  const level = fs.readFileSync(path.join(root, 'src/components/rewards/OceanLevel.tsx'), 'utf8');
  assert.match(level, /<OceanTierCards current=\{tier\} points=\{total\}/);
});
