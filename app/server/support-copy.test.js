// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const extras = fs.readFileSync(path.resolve(import.meta.dirname, '../src/pages/Extras.tsx'), 'utf8');

test('player help never shows credentials or developer setup notes', () => {
  for (const note of [/admin123/, /admin account/i, /stored locally/i, /local network/i, /two browser windows/i]) {
    assert.doesNotMatch(extras, note);
  }
});

test('each help question is a real button that reports whether it is open', () => {
  assert.match(extras, /<button type="button" className="faq-q" aria-expanded=\{open === i\}/);
  assert.doesNotMatch(extras, /className="faq-item" onClick=/);
  // Its minus sign promises that pressing it again closes the answer.
  assert.match(extras, /onClick=\{\(\) => setOpen\(\(current\) => \(current === i \? -1 : i\)\)\}/);
});

test('help never promises a hand the player left before it ended', () => {
  // Leaving mid-hand records no history for that seat (table.js stand), so the hand is not theirs.
  assert.doesNotMatch(extras, /Every hand you play(ed)? is saved/);
  assert.match(extras, /A hand is saved to your account when you stay seated until it ends\./);
  assert.match(extras, /Each hand you stay seated for until it ends is saved to your account/);
});

test('help answers name the controls that exist', () => {
  assert.match(extras, /Hand History shows your 60 most recent hands; Last 1 Year hides any of them older than a year\. Open a hand to see its board, pot, result and winner\./);
  // The server returns only the latest 60 hands, so no filter can reach an older one.
  assert.doesNotMatch(extras, /All time for older/);
  assert.match(extras, /choose Launch My Casino, then Review membership\./);
  // /hand-history renders PokerCraft, which lists hands without a replay.
  assert.doesNotMatch(extras, /Replay any of them|replay the board|choose Start your club/);
});
