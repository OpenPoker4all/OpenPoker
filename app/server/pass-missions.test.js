// Pass & Missions is Play Money: no dollar signs, the same card look as the Trophy Store, and no old ladders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Rewards hands the Pass & Missions section to its own component', () => {
  const rewards = read('src/pages/Rewards.tsx');
  assert.match(rewards, /<PassMissions initialTab=\{initialTab\} \/>/);
  assert.doesNotMatch(rewards, /reward-track|Fish ranks|claimDaily|doSpin/);
});

test('Pass & Missions shows Play Money without any dollar sign', () => {
  const src = read('src/components/rewards/PassMissions.tsx');
  const text = src.replace(/\$\{/g, '');
  assert.doesNotMatch(text, /\$/, 'no $ outside template expressions');
  assert.doesNotMatch(src, /\bmoney\(/, 'uses the Play Money formatter, not money()');
  assert.match(src, /playMoney\(/);
  assert.match(src, /Play Money/);
  assert.doesNotMatch(src, /Fish ranks|Plankton|Killer Whale/);
  assert.match(src, /import '\.\/pass-missions\.css'/);
});

test('Pass & Missions cards use the Trophy Store card look', () => {
  const css = read('src/components/rewards/pass-missions.css');
  assert.match(css, /linear-gradient\(180deg, #161b26, #0e1219\)/);
  assert.match(css, /#ffe08a/);
});

test('a mission names the reward its claim really pays', () => {
  const src = read('src/components/rewards/PassMissions.tsx');
  assert.match(src, /walletAmount\(m\.reward_kind, m\.reward\)/, '"PLAY" rewards are whole Play Money, not hundredths');
  assert.doesNotMatch(src, /Play Money ticket/, 'a ticket reward is a number of tickets, not a ticket of that value');
});
