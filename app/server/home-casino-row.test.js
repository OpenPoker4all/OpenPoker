// Home Casino row: each card opens its own slot game, and the facts it shows match the game.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const feed = fs.readFileSync(path.join(root, 'src/components/home/HomeFeed.tsx'), 'utf8');
const slots = fs.readFileSync(path.join(root, 'server/slots.js'), 'utf8');
const CARDS = [
  ['olympus-gold', 'CLASSIC', 'Medium'],
  ['disco-cat', 'NEW', 'Low'],
  ['robo-rush', 'HOT', 'Low'],
  ['clover-cash', 'JACKPOT', 'High'],
];

test('every casino card opens its own slot game', () => {
  assert.match(feed, /navigate\(`\/slots\/\$\{g\.id\}`\)/);
  for (const [id] of CARDS) assert.match(feed, new RegExp(`id: '${id}'`), id);
});

test('badge and volatility on each card match the game definition', () => {
  for (const [id, badge, vol] of CARDS) {
    assert.match(slots, new RegExp(`id: '${id}'[^]*?badge: '${badge}'[^]*?volatility: '${vol}'`), id);
    assert.match(feed, new RegExp(`id: '${id}'[^}]*badge: '${badge}'[^}]*volatility: '${vol}'`), id);
  }
});
