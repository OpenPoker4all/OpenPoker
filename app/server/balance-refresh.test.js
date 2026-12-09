// The header balance must follow buy-ins and cash-outs: the lobby reloads the player's
// balance when it opens, and the table reloads it the moment the player's seat goes away.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('the lobby reloads the balance when it opens', () => {
  assert.match(read('src/pages/Lobby.tsx'), /useEffect\(\(\) => \{ void refreshUser\(\); \}, \[refreshUser\]\);/);
});

test('the table reloads the balance when the player stops being seated', () => {
  const src = read('src/pages/TablePage.tsx');
  assert.match(src, /wasSeatedRef/);
  assert.match(src, /if \(wasSeated && !seated\) void refreshUser\(\);/);
});
