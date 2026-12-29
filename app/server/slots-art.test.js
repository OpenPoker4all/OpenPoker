// Slots art pass: 3D scenes on the tiles that have one, a top-prize meter from the real paytable,
// today's best per game (grouped on the server), and first-spin states instead of empty dashes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { PAYLINES, SLOT_GAMES, slotCatalog, slotRules, slotTopPrize, spinSlots } from './slots.js';
import { firstSpinGame, slotArt, topWinCard } from '../src/lib/slotArt.ts';
import { slotBestToday } from './slot-best-today.js';
import { DatabaseSync } from 'node:sqlite';

const pub = (p) => new URL(`../public${p}`, import.meta.url);

test('the top prize is what an all-wild spin at the highest bet really pays', () => {
  for (const game of SLOT_GAMES) {
    const bet = Math.max(...game.bets);
    const allWild = spinSlots(bet, () => 0.999999, game.id);
    assert.ok(allWild.grid.flat().every((s) => s === 'wild'), `${game.id} all-wild grid`);
    assert.equal(slotTopPrize(game), allWild.win, game.id);
    assert.equal(allWild.lines.length, PAYLINES.length);
  }
});

test('the catalogue carries the top prize but still no paytable or weights', () => {
  for (const g of slotCatalog()) {
    assert.ok(Number.isInteger(g.topPrize) && g.topPrize > 0, g.id);
    assert.equal(g.paytable, undefined);
    assert.equal(g.weights, undefined);
  }
});

test('every slot has its own cover, scene and eight symbols, and every file exists', () => {
  for (const g of SLOT_GAMES) {
    assert.deepEqual(slotArt(g.id), { src: `/assets/slots/${g.id}/cover.webp`, scene: true });
    for (const name of ['cover', 'scene', ...Object.keys(g.glyphs)]) assert.ok(existsSync(pub(`/assets/slots/${g.id}/${name}.webp`)), `${g.id}/${name}`);
  }
  assert.deepEqual(slotArt('community-slot'), { src: '/assets/slots/community-slot.svg', scene: false });
});

test('the public paytable is what the reels really pay', () => {
  for (const g of SLOT_GAMES) {
    const rules = slotRules(g.id);
    assert.deepEqual(rules.paytable, g.paytable);
    assert.deepEqual(rules.paylines, PAYLINES);
    assert.equal(rules.weights, undefined);
  }
  assert.equal(slotRules('nope'), null);
});

test("today's best per game is grouped on the server, so a small win still shows", () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE transactions (user_id INTEGER, kind TEXT, currency TEXT DEFAULT 'USD', amount INTEGER,
    memo TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  const add = db.prepare('INSERT INTO transactions (user_id, kind, amount, memo, created_at) VALUES (1, ?, ?, ?, ?)');
  for (let i = 0; i < 30; i += 1) add.run('slots', 90000 + i, `Slots Disco Cat win ${90000 + i}`, new Date().toISOString());
  add.run('slots', 300, 'Slots Robo Rush win 300', new Date().toISOString());
  add.run('slots', 200, 'Slots Robo Rush win 200', new Date().toISOString());
  add.run('slots', -100, 'Slots Clover Cash spin', new Date().toISOString());
  add.run('roulette', 700, 'Roulette win', new Date().toISOString());
  add.run('slots', 5000, 'Slots Olympus Gold win 5000', '2020-01-01 00:00:00');
  const best = slotBestToday(db, SLOT_GAMES);
  assert.deepEqual(best, { 'Disco Cat': 90029, 'Robo Rush': 300 });
});

test('the top-win card invites the first win instead of a dash', () => {
  const card = topWinCard(null, String, () => 'x');
  assert.equal(card.empty, true);
  assert.doesNotMatch(card.amount, /—/);
  assert.deepEqual(topWinCard({ nick: 'Ann', amount: 500, kind: 'slots', memo: 'm', created_at: '' }, (c) => `${c / 100}`, () => 'Disco Cat'),
    { amount: '5', note: 'Ann · Disco Cat', empty: false });
  assert.equal(firstSpinGame([{ id: 'a', badge: 'NEW' }, { id: 'b', badge: 'FEATURED' }])?.id, 'b');
  assert.equal(firstSpinGame([]), null);
});

test('the page shows the meter, the today line and the first-spin buttons', () => {
  const page = readFileSync(new URL('../src/pages/Slots.tsx', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  assert.match(page, /className="slot-meter"/);
  assert.match(page, /No win yet today · be the first/);
  assert.match(page, /Spin \{firstSpin\.name\} →/);
  assert.doesNotMatch(page, /'—'/);
  assert.match(main, /import '\.\/desktop-slot-game\.css';\nimport '\.\/slots-art\.css';/);
});
