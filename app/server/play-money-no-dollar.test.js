// SPDX-License-Identifier: AGPL-3.0-only
// Play Money never carries a "$": table stakes, buy-in ranges and the Bad Beat Jackpot on home and in the lobby.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Play Money stakes go through playMoney (no "$"); organizer tables read in Cash Chips', () => {
  const helper = read('src/lib/tableStakes.ts');
  assert.match(helper, /if \(t\.chip_economy\) return `\$\{Math\.round\(t\.sb \|\| 0\)\.toLocaleString\(appLocale\(\)\)\}\/\$\{cashChips\(t\.bb\)\}`;/);
  assert.match(helper, /return `\$\{playMoney\(t\.sb, compact\)\}\/\$\{playMoney\(t\.bb, compact\)\}`;/);
  assert.match(read('src/lib/tournamentMoney.ts'), /return money\(cents, compact\)\.replace\('\$', ''\);/);
});

test('home, the cash hero and the lobby format Play Money without "$"', () => {
  for (const file of ['src/components/mobile/MobileHome.tsx', 'src/components/home/HomeFeed.tsx', 'src/components/home/ForYouRow.tsx', 'src/pages/Lobby.tsx']) {
    const source = read(file);
    assert.doesNotMatch(source, /money\((t|table|seatTable)\.(sb|bb)\b/, file);
    assert.match(source, /tableStakes\(/, file);
  }
  assert.match(read('src/components/mobile/MobileHome.tsx'), /<b>\{playMoney\(jackpot\)\}<\/b>/);
  assert.match(read('src/components/CashHero.tsx'), /title: playMoney\(jackpot\)/);
  assert.doesNotMatch(read('src/pages/Lobby.tsx'), /money\(table\.(min|max)_buyin/);
});
