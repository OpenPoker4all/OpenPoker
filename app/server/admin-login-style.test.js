// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');

test('Admin loads the sign-in look and its account form can wrap', () => {
  const page = read('pages/Admin.tsx');
  const look = read('admin-login-style.css');
  assert.match(page, /import '\.\.\/admin-login-style\.css';/);
  assert.match(page, /className="row admin-provision"/);
  assert.match(look, /\.admin-provision \{ flex-wrap: wrap; \}/);
  // The phone tab bar covers the page's end: the spacing below the content belongs to workspace-gold.css.
  assert.doesNotMatch(look, /\.admin-main \{[^}]*(padding:|padding-bottom)/);
  // Phones show each table row as a card, so no table may be wider than the screen there.
  assert.doesNotMatch(look, /\.admin-table[^{}]*\{[^}]*min-width/);
  // Game settings are labelled fields in columns: only a checkbox line takes the whole row.
  assert.doesNotMatch(look, /\.admin-form > label \{/);
});

test('the Organizer workspace no longer carries the old green palette', () => {
  const css = read('organizer-workspace.css');
  for (const green of ['#15221c', '#3d5246', '#2b4434', '#0b1510', '#111c18']) assert.ok(!css.includes(green), green);
});
