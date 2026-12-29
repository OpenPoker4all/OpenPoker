// Water Points: GGPoker's Tide Points with Play Money. 100 points per 1 Play Money of rake paid (1 per cent),
// split between the players who put chips in the pot by their share of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './test-helpers.js'; // First: it gives db.js a data folder of its own.
import { oceanPoints } from './ocean-progress.js';
import { publicUser } from './db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cash = { cfg: {}, tournament: null, spin: null };
const a = { isBot: false, totalBet: 600 };
const b = { isBot: false, totalBet: 300 };
const bot = { isBot: true, totalBet: 100 };
const players = [a, b, bot];

test('each player earns 1 point per cent of rake, by their share of the pot', () => {
  // rake 50 cents on a 1,000 pot: a put in 60%, b 30%, the bot 10%
  assert.equal(oceanPoints(cash, a, 50, players), 30);
  assert.equal(oceanPoints(cash, b, 50, players), 15);
  assert.equal(oceanPoints(cash, bot, 50, players), 0, 'bots never earn');
});

test('no rake, organizer Cash Chip tables, tournaments and Spins earn nothing', () => {
  assert.equal(oceanPoints(cash, a, 0, players), 0);
  assert.equal(oceanPoints({ cfg: { chip_economy: 1 } }, a, 50, players), 0);
  assert.equal(oceanPoints({ cfg: {}, tournament: { id: 1 } }, a, 50, players), 0);
  assert.equal(oceanPoints({ cfg: {}, spin: { id: 1 } }, a, 50, players), 0);
  assert.equal(oceanPoints(cash, { isBot: false, totalBet: 0 }, 50, players), 0);
});

test('the server credits ocean_points per hand and sends them with the user', () => {
  const src = fs.readFileSync(path.join(root, 'server/index.js'), 'utf8');
  const fn = src.slice(src.indexOf('function rewardHandPlayed'), src.indexOf('function rewardHandPlayed') + 1200);
  assert.match(fn, /oceanPoints\(table, p, summary\?\.rake/);
  assert.match(fn, /ocean_points = ocean_points \+ \?/);
  assert.equal(publicUser({ id: 1, login: 'a', ocean_points: 4200 }).ocean_points, 4200);
  assert.equal(publicUser({ id: 1, login: 'a' }).ocean_points, 0);
});

test('every rank screen ranks by Water Points and says how they are earned', () => {
  for (const rel of ['src/pages/MyPage.tsx', 'src/components/mobile/MobileAccountHub.tsx', 'src/pages/Rewards.tsx']) {
    assert.match(fs.readFileSync(path.join(root, rel), 'utf8'), /ocean_points/, rel);
  }
  for (const rel of ['src/components/ocean/OceanRankStrip.tsx', 'src/components/rewards/OceanLevel.tsx', 'src/components/ocean/OceanTierCards.tsx']) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.match(src, /Water Points/, rel);
    assert.doesNotMatch(src, /Play Money bet/, rel);
  }
  const rewards = fs.readFileSync(path.join(root, 'src/pages/Rewards.tsx'), 'utf8');
  assert.match(rewards, /100 Water Points for every 1 Play Money of rake/);
});
