// A seat's last action ("Call 20") uses the table's amount format: chips in tournaments and
// Play Money, dollars only at cash tables. It printed "Call $0.20" in Play Money events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { amountLabel } from '../src/lib/chipDisplay.ts';

const chipsInTournament = (v) => Math.round(v).toLocaleString('en-US');

test('a tournament call reads in chips, or BB when that view is on', () => {
  assert.equal(amountLabel(20, { mode: 'chips', bb: 20, tournament: true, formatChips: chipsInTournament }), '20');
  assert.equal(amountLabel(40, { mode: 'bb', bb: 20, tournament: true, formatChips: chipsInTournament }).includes('$'), false);
});

test('the seat action label uses the table amount format, not dollars', () => {
  const page = readFileSync(new URL('../src/pages/TablePage.tsx', import.meta.url), 'utf8');
  assert.match(page, /\{p\.lastAction\.action\}\{p\.lastAction\.amount \? ` \$\{amt\(p\.lastAction\.amount\)\}` : ''\}/);
  assert.doesNotMatch(page, /p\.lastAction\.amount \? ` \$\{money\(/);
});
