// GG marks the field's top three chip stacks with a numbered medal on the seat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chipLeaders } from './chip-leaders.js';
import { seatChipRank } from '../src/lib/chipRank.ts';

const field = [
  { id: 1, stack: 900 }, { id: 2, stack: 4000 }, { id: 3, stack: 2500 },
  { id: 4, stack: 2500 }, { id: 5, stack: 0 }, { id: 6, stack: 1200 },
];

test('the top three stacks in the field, biggest first; ties keep the earlier player', () => {
  assert.deepEqual(chipLeaders(field), [2, 3, 4]);
});

test('busted players and an empty field give no leaders', () => {
  assert.deepEqual(chipLeaders([{ id: 9, stack: 0 }]), []);
  assert.deepEqual(chipLeaders([]), []);
});

test('a seat gets its medal from the field leaders', () => {
  assert.equal(seatChipRank(2, [2, 3, 4]), 1);
  assert.equal(seatChipRank('4', [2, 3, 4]), 3);
  assert.equal(seatChipRank(6, [2, 3, 4]), null);
  assert.equal(seatChipRank(null, [2, 3, 4]), null);
  assert.equal(seatChipRank(2, undefined), null);
});

test('field-wide leaders reach every table of the event', () => {
  const index = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(index, /table\.tournament\.chipLeaders = chipLeaders\(room\.alivePlayers\(\)\)/);
  const table = readFileSync(new URL('./table.js', import.meta.url), 'utf8');
  assert.match(table, /chipLeaders: this\.tournament\.chipLeaders \?\? null/);
  const page = readFileSync(new URL('../src/pages/TablePage.tsx', import.meta.url), 'utf8');
  assert.match(page, /<ChipRankMedal /);
});
