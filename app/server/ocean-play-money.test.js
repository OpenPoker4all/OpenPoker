// Rookie → Shark ladder: ranked by Play Money bet in poker (cash tables), not XP.
import test, {after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { OCEAN_TIERS, oceanRank } from '../src/lib/oceanRank.ts';
import { playMoneyBet } from './ocean-progress.js';
// Import the wallet mapper against isolated data, never the checkout's ignored DB.
const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'openplayers-ocean-test-'));
process.env.GGPOKER_DATA=dataDir;
const {db,publicUser}=await import('./db.js');
after(()=>{db.close();fs.rmSync(dataDir,{recursive:true,force:true});});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the ladder keeps the eight GGPoker-style ranks and milestones, Rookie to Shark', () => {
  assert.deepEqual(OCEAN_TIERS.map((t) => [t.name, t.min]), [
    ['Rookie', 0], ['Shrimp', 10_000], ['Crab', 50_000], ['Turtle', 200_000],
    ['Octopus', 750_000], ['Dolphin', 2_000_000], ['Whale', 5_000_000], ['Shark', 10_000_000],
  ]);
  assert.ok(Object.isFrozen(OCEAN_TIERS));
});

test('rank, next rank and progress follow Play Money played', () => {
  const fish = oceanRank(8_200);
  assert.equal(fish.tier.name, 'Rookie');
  assert.equal(fish.next?.name, 'Shrimp');
  assert.equal(fish.left, 1_800);
  assert.equal(fish.pct, 82);

  const crab = oceanRank(125_000);
  assert.equal(crab.tier.name, 'Crab');
  assert.equal(crab.left, 75_000);
  assert.equal(crab.pct, 50);

  const shark = oceanRank(12_000_000);
  assert.equal(shark.tier.name, 'Shark');
  assert.equal(shark.next, null);
  assert.equal(shark.pct, 100);
  assert.equal(shark.left, 0);
});

test('bad or missing totals count as a new Rookie', () => {
  for (const v of [undefined, null, -5, NaN]) assert.equal(oceanRank(v).tier.name, 'Rookie');
});

test('only Play Money bet at cash tables counts; organizer chips, tournaments and bots do not', () => {
  const cash = { cfg: {}, tournament: null };
  assert.equal(playMoneyBet(cash, { isBot: false, totalBet: 300 }), 300);
  assert.equal(playMoneyBet(cash, { isBot: false, totalBet: 0 }), 0);
  assert.equal(playMoneyBet(cash, { isBot: true, totalBet: 300 }), 0);
  assert.equal(playMoneyBet({ cfg: { chip_economy: 1 }, tournament: null }, { isBot: false, totalBet: 300 }), 0);
  assert.equal(playMoneyBet({ cfg: {}, tournament: { id: 't1' } }, { isBot: false, totalBet: 300 }), 0);
  assert.equal(playMoneyBet(cash, { isBot: false, totalBet: -10 }), 0);
  assert.equal(playMoneyBet(cash, { isBot: false, totalBet: 12.6 }), 13);
});

test('the server adds each hand\'s Play Money bet to pm_played and sends it with the user', () => {
  const src = fs.readFileSync(path.join(root, 'server/index.js'), 'utf8');
  const fn = src.slice(src.indexOf('function rewardHandPlayed'), src.indexOf('function rewardHandPlayed') + 900);
  assert.match(fn, /playMoneyBet\(table, p\)/);
  assert.match(fn, /pm_played = pm_played \+ \?/);
  assert.equal(publicUser({ id: 1, login: 'a', pm_played: 4200 }).pm_played, 4200);
  assert.equal(publicUser({ id: 1, login: 'a' }).pm_played, 0);
});

test('My Page and the Ocean Level page show Play Money, not XP, for the ladder', () => {
  for (const rel of ['src/components/mobile/MobileAccountHub.tsx', 'src/pages/MyPage.tsx', 'src/components/rewards/OceanLevel.tsx']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(src, /oceanRank\(/, `${rel} uses the shared ladder`);
  }
  const ocean = fs.readFileSync(path.join(root, 'src/components/rewards/OceanLevel.tsx'), 'utf8');
  assert.doesNotMatch(ocean, /\bXP\b/);
  assert.match(ocean, /Play Money/);
});
