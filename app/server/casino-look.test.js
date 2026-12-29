// SPDX-License-Identifier: AGPL-3.0-only
// What keeps the casino tables still and readable: card marks, card places and the button styles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardPlaces, cornerOf, isPipDown, pipsOf } from '../src/casino/logic/cardFace.ts';

const css = readFileSync(new URL('../src/casino/casino.css', import.meta.url), 'utf8');
const blackjack = readFileSync(new URL('../src/casino/tables/Blackjack.tsx', import.meta.url), 'utf8');

test('every number card shows its own number of marks, balanced around the middle', () => {
  for (const [rank, count] of [['2', 2], ['3', 3], ['4', 4], ['5', 5], ['6', 6], ['7', 7], ['8', 8], ['9', 9], ['T', 10]]) {
    const pips = pipsOf(rank);
    assert.equal(pips.length, count, rank);
    assert.equal(new Set(pips.map((p) => `${p.x},${p.y}`)).size, count, `${rank} has no marks on top of each other`);
    assert.equal(pips.reduce((sum, p) => sum + p.x, 0) / count, 50, `${rank} is centred`);
    if (rank !== '7') assert.equal(pips.reduce((sum, p) => sum + p.y, 0) / count, 70, `${rank} is level`); // a 7 has one extra mark on top
  }
  for (const rank of ['A', 'J', 'Q', 'K']) assert.deepEqual(pipsOf(rank), []);
  assert.equal(isPipDown({ x: 50, y: 110 }), true);
  assert.equal(isPipDown({ x: 50, y: 70 }), false);
  assert.equal(cornerOf('T'), '10');
  assert.equal(cornerOf('K'), 'K');
});

test('a hand keeps room for its first cards and grows only after them', () => {
  assert.deepEqual([0, 1, 2, 3, 6].map((dealt) => cardPlaces(dealt, 2)), [2, 2, 2, 3, 6]);
});

test('hovering never repaints the gold and green buttons with the dark button colour', () => {
  const dark = [...css.matchAll(/^\s*(\.cg-act[^{]*:hover[^{]*)\{([^}]*)\}/gm)].filter((m) => /background/.test(m[2]));
  assert.ok(dark.length > 0);
  for (const [, selector] of dark) assert.match(selector, /:not\([^)]*\.is-main[^)]*\.is-cash/);
});

test('Blackjack keeps both button sets in one place, so the table keeps its size', () => {
  assert.equal(blackjack.match(/className=(?:"|\{')cg-dock-set/g)?.length, 2);
  assert.match(css, /\.cg-dock-set \{ grid-area: 1 \/ 1;/);
});
