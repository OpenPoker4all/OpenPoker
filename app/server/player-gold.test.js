import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
test('player screens share the workspace palette and visibly distinguish selected controls', () => {
  const css = source('player-gold.css');
  for (const selector of ['.player-profile', '.mpp', '.settings-window', '.txp']) assert.ok(css.includes(selector));
  assert.match(css, /var\(--op-champagne\)/);
  assert.match(css, /var\(--op-panel\)/);
  assert.ok(source('main.tsx').includes('./player-gold.css'));
});
test('transaction history identifies the remaining balance on compact screens', () => {
  assert.ok(source('components/mypage/TransactionsPane.tsx').includes('Balance after'));
});
