// OpenPlayers Ocean rank badges and banner: original art, one badge per rank, no GGPoker-era files left.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OCEAN_TIERS, rankArt, REWARDS_BANNER } from '../src/lib/oceanRank.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = (url) => path.join(root, 'public', url);
const SOURCES = ['src/components/rewards/OceanLevel.tsx', 'src/components/ocean/OceanRankStrip.tsx', 'src/pages/Ocean.tsx', 'src/ocean.css', 'src/pages/Rewards.tsx'];

test('every rank has its own OpenPlayers badge as a WebP file', () => {
  for (const t of OCEAN_TIERS) {
    const url = rankArt(t);
    assert.equal(url, `/assets/ocean/dangg-rank-${t.rank === 0 ? 'fish' : t.name.toLowerCase()}.webp`);
    const buf = fs.readFileSync(pub(url));
    assert.equal(buf.subarray(0, 4).toString(), 'RIFF');
    assert.equal(buf.subarray(8, 12).toString(), 'WEBP');
  }
  assert.ok(fs.existsSync(pub(REWARDS_BANNER)));
});

test('the GGPoker-era Ocean images are gone and nothing points at them', () => {
  for (let i = 0; i < 8; i += 1) assert.ok(!fs.existsSync(pub(`/assets/ocean/Ocean_Rewards_Rank_${i}.png`)));
  assert.ok(!fs.existsSync(pub('/assets/ocean/Banner_Ocean_Whale.png')));
  for (const rel of SOURCES) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, rel), 'utf8'), /Ocean_Rewards_Rank|Banner_Ocean_Whale/, rel);
  }
});

test('About OpenPlayers Rewards explains the Play Money ladder, not XP', () => {
  const src = fs.readFileSync(path.join(root, 'src/pages/Rewards.tsx'), 'utf8');
  const about = src.slice(src.indexOf("section === 'about'"), src.indexOf("section === 'store'"));
  assert.match(about, /Play Money/);
  assert.match(about, /<OceanTierCards /);
  assert.doesNotMatch(about, /\bXP\b/);
});
