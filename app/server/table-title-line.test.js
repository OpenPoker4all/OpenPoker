// Desktop tournament table: GG's window title names the event, buy-in, blinds and table in one line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tableTitleLine } from '../src/lib/tableTitleLine.ts';

const money = (cents) => '$' + (cents / 100).toFixed(2);

test('a cash-wallet event shows the buy-in in money, then blinds and table', () => {
  assert.equal(
    tableTitleLine({ name: 'Bounty Hunters', buyin: 100, fee: 8, sb: 400, bb: 800, tableIndex: 1 }, 'cash', money),
    'Bounty Hunters · Buy-in $1.08 · Blinds 400 | 800 · Table 1',
  );
});

test('a Play Money event shows buy-in plus fee in Play Money', () => {
  assert.equal(
    tableTitleLine({ name: 'PKO Check', buyin: 1000, fee: 100, sb: 100, bb: 200, tableIndex: 2 }, 'play_money', money),
    'PKO Check · Buy-in 1,000 + 100 Play Money · Blinds 100 | 200 · Table 2',
  );
});

test('a free event or an unknown buy-in leaves the buy-in out', () => {
  assert.equal(tableTitleLine({ name: 'Freeroll', buyin: 0, fee: 0, sb: 10, bb: 20 }, 'play_money', money), 'Freeroll · Blinds 10 | 20 · Table 1');
  assert.equal(tableTitleLine({ name: 'Old room', sb: 10, bb: 20, tableIndex: 3 }, 'cash', money), 'Old room · Blinds 10 | 20 · Table 3');
});

test('the room and the table snapshot carry the buy-in, and desktop shows the line instead of repeats', () => {
  const index = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(index, /buyin: Number\(t\.buyin\) \|\| 0, fee: Number\(t\.fee\) \|\| 0,/);
  const table = readFileSync(new URL('./table.js', import.meta.url), 'utf8');
  assert.match(table, /buyin: this\.tournament\.buyin \?\? null,/);
  const css = readFileSync(new URL('../src/table-desktop.css', import.meta.url), 'utf8');
  assert.match(css, /stage-wide\)\[class\] \.tt-title-line \{ display: inline;/);
  assert.match(css, /stage-wide\)\[class\] :is\(\.tt-title-name, \.tt-title-dup\) \{ display: none; \}/);
});
