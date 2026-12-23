import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { crowdLabel, fieldLabel } from '../src/lib/fieldCount.ts';
import { leaderboardRows } from '../src/lib/rushPools.ts';
import { mergeLeaderboard } from './rush-lobby.js';

const source = (file) => fs.readFileSync(path.resolve(import.meta.dirname, '../src', file), 'utf8');

test('a field says how many of its players are bots', () => {
  assert.equal(fieldLabel({ entrants: 120, bots: 118 }), '2 + 118 BOT');
  assert.equal(fieldLabel({ entrants: 54, bots: 54 }), '54 BOT');
  assert.equal(fieldLabel({ entrants: 7, bots: 0 }), '7');
  assert.equal(fieldLabel({ entrants: 7 }), '7');
  assert.equal(fieldLabel({}), '0');
});

test('the crowd at the tables counts every seat and names the bots', () => {
  assert.equal(crowdLabel([{ players: 3, bots: 3 }, { players: 4, bots: 3 }, { players: 0 }]), '7 at the tables (6 BOT)');
  assert.equal(crowdLabel([{ players: 2, bots: 0 }]), '2 at the tables');
  assert.equal(crowdLabel([]), null);
});

test('a bot on the Fast Fold leaderboard is marked as one', () => {
  const users = new Map([[1, { id: 1, nick: 'NitWizard', country: 'DE', isBot: 1 }], [2, { id: 2, nick: 'Ana', country: '', isBot: 0 }]]);
  const board = mergeLeaderboard({ cashdrops: [], wins: [{ id: 1, amount: 900 }, { id: 2, amount: 500 }], users });
  assert.deepEqual(board.map((r) => r.isBot), [true, false]);
  assert.deepEqual(leaderboardRows(board).map((r) => r.isBot), [true, false]);
});

test('help explains the bots without promising what they do not do', () => {
  const help = source('pages/Extras.tsx');
  assert.match(help, /Why are there bots\?/);
  // bot-brain.js weighs equity against pot odds; bot-learning.js records bot-only hands.
  assert.match(help, /compares its chance of winning with the price of a call/);
  assert.match(help, /do not learn from your hands/);
  assert.match(help, /learn from hands played only by bots/);
});
