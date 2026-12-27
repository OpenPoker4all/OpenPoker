// SPDX-License-Identifier: AGPL-3.0-only
// Poker cards are drawn as shapes: every design a player can pick has one, and no picture is stretched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardFrontOf } from '../src/components/cardFronts.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const choices = [...read('../src/pages/Promotions.tsx').match(/\{\(\[\['official', 'Official'\].*?as const\)/s)[0].matchAll(/\['([a-z-]+)', '/g)].map((m) => m[1]);

test('every official design in settings is drawn, and the text designs stay text', () => {
  assert.equal(choices.length, 9);
  for (const id of choices) assert.equal(cardFrontOf(id) !== null, id.startsWith('official'), id);
  const drawn = choices.filter((id) => id.startsWith('official')).map((id) => JSON.stringify(cardFrontOf(id)));
  assert.equal(drawn.length, 6);
});

test('four-colour designs keep their colours, and an unknown official design gets the default', () => {
  assert.deepEqual(choices.filter((id) => cardFrontOf(id)?.four), ['official-classic-four', 'official-four', 'official-filled']);
  assert.deepEqual(cardFrontOf('official-old'), cardFrontOf('official'));
  assert.equal(cardFrontOf('jumbo'), null);
});

test('no style stretches the old small card pictures', () => {
  for (const file of ['responsive.css', 'card-polish.css', 'card-art.css', 'table-desktop.css', 'table-phone-layout.css']) {
    assert.doesNotMatch(read(`../src/${file}`), /cards\/faces/, file);
  }
});

test('four-colour mode recolours the default design only, never the gold or two-colour ones', () => {
  const css = read('../src/card-art.css');
  const recoloured = [...css.matchAll(/\.four-color ([^,{]+)/g)].map((m) => m[1].trim());
  assert.deepEqual(recoloured, ['.pcard.art-official.s-d', '.pcard.art-official.s-c']);
  assert.match(css, /\.card-art \{[^}]*color: var\(--ink\)/, 'the drawing takes its own ink, not the colour of the card around it');
});
