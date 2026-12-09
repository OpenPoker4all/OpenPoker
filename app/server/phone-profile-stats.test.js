// SPDX-License-Identifier: AGPL-3.0-only
// Phone profile: the stats sit in a 2×2 grid so Edit profile is on the first screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('own and public profiles mark their stats grid, and phones lay it out 2×2', () => {
  assert.match(read('src/pages/Extras.tsx'), /<div className="grid g4 profile-stats"/);
  assert.match(read('src/pages/PublicMemberProfile.tsx'), /<section className="grid g4 profile-stats"/);
  assert.match(read('src/phone-shell.css'), /\.grid\.profile-stats \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 10px; \}/);
});
