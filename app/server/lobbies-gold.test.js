import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
test('game menus and lobby rows use the workspace palette', () => {
  const styles = read('game-lobbies.css');
  assert.ok(read('main.tsx').includes('./game-lobbies.css'));
  for (const selector of ['.mg-row', '.mt-row', '.me-row', '.mc-row', '.tref-row', '.casino-card', '.table-row']) {
    assert.ok(styles.includes(selector), selector);
  }
  assert.match(styles, /var\(--op-panel\)/);
  assert.match(styles, /var\(--op-champagne\)/);
});
