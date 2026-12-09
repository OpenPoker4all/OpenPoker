import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { totalBalance, playMoneyUnits } from '../src/lib/walletTotals.ts';

const root = path.resolve(import.meta.dirname, '..');

test('totalBalance sums per-organizer balances and ignores bad or negative rows', () => {
  assert.equal(totalBalance([{ balance: 1200 }, { balance: 300 }]), 1500);
  assert.equal(totalBalance([{ balance: -5 }, { balance: Number.NaN }, { balance: 7 }]), 7);
  assert.equal(totalBalance(null), 0);
  assert.equal(totalBalance([]), 0);
});

test('playMoneyUnits turns stored cents into whole Play Money', () => {
  assert.equal(playMoneyUnits(600000), 6000);
  assert.equal(playMoneyUnits(undefined), 0);
});

test('the account menu shows Play Money, Cash Chips and Diamonds instead of USD, P$, T$ and XP', () => {
  const source = fs.readFileSync(path.join(root, 'src/components/QuickMenu.tsx'), 'utf8');
  for (const label of ['Play Money', 'Cash Chips', 'Diamonds']) assert.match(source, new RegExp(`>${label}<`));
  for (const label of ['USD', 'P\\$', 'T\\$', 'XP']) assert.doesNotMatch(source, new RegExp(`<small>${label}</small>`));
});

test('no UI page renders legacy T$ currency prefixes for tournament tickets', () => {
  for (const rel of ['src/pages/MyPage.tsx', 'src/pages/Promotions.tsx', 'src/pages/Admin.tsx']) {
    const source = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.doesNotMatch(source, /T\$/, `${rel} should not render legacy T$ currency prefix`);
  }
});
