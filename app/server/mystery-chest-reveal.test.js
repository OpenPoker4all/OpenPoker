// GG reveals a Mystery Bounty by opening a locked wooden treasure chest with a "?" on the lid,
// not an envelope. The knockout (PKO) reveal keeps its envelope; neither shows the old brand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tsx = readFileSync(new URL('../src/components/BountyReveal.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/components/bounty-reveal.css', import.meta.url), 'utf8');

test('a mystery award opens a chest with a lid, a keyhole plate and a question mark', () => {
  assert.match(tsx, /award\.mystery\s*\?\s*<div className="bounty-chest"/);
  for (const part of ['bounty-chest-lid', 'bounty-chest-body', 'bounty-chest-lock', 'bounty-chest-glow']) assert.match(tsx, new RegExp(part));
  assert.match(css, /\.bounty-reveal\.opening \.bounty-chest-lid/);
  assert.match(css, /\.bounty-reveal\.opening \.bounty-chest-glow/);
});

test('the old brand text is gone from the reveal', () => {
  assert.doesNotMatch(tsx, /DAN GG/);
});

test('reduced motion hides the chest like the envelope', () => {
  assert.match(css, /\.bounty-sparks,\.bounty-envelope,\.bounty-chest\{display:none\}/);
});

test('a golden key slides into the lock and turns before the chest opens', () => {
  assert.match(tsx, /<div className="bounty-chest-key"/);
  assert.match(css, /@keyframes bounty-key-turn/);
  assert.match(css, /\.bounty-reveal\.sealed \.bounty-chest-key\{[^}]*animation:bounty-key-turn/);
  assert.match(css, /\.bounty-reveal\.opening \.bounty-chest-key/);
  assert.match(css, /\.bounty-sparks,\.bounty-envelope,\.bounty-chest\{display:none\}/);
});

test('the mystery amount sits on a wooden board; a knockout bounty keeps the plain amount', () => {
  assert.match(tsx, /className=\{award\.mystery\s*\?\s*'bounty-value bounty-board'\s*:\s*'bounty-value'\}/);
  assert.match(css, /\.bounty-board\{[^}]*repeating-linear-gradient/);
  assert.match(css, /\.bounty-reveal\.revealed \.bounty-board\{[^}]*animation:bounty-board-drop/);
});
