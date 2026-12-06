// SPDX-License-Identifier: AGPL-3.0-only
// The phone welcome screen: the footer links sit on one line in one size, with no orphan divider.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'src/phone-shell.css'), 'utf8');
const phone = css.slice(css.lastIndexOf('/* Welcome screen footer on phones'));

test('phone footer links stay on one line in one font size', () => {
  assert.match(phone, /\.login2-foot \{ flex-wrap: nowrap;[^}]*white-space: nowrap; \}/);
  assert.match(phone, /\.login2-foot button, \.login2-foot a \{ font: inherit;/);
  assert.match(phone, /\.login2-foot \.divider \{ display: none; \}/);
});

test('the tagline keeps a gap above Join on short screens', () => {
  assert.match(phone, /\.login2-splash-actions \{ margin-top: 16px; \}/);
});
