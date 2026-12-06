// The always-on showcase tournaments were env-only (GGPOKER_SHOWCASE_TOURNAMENTS), so turning
// them off meant a redeploy. The env var is now the default and the showcase_tournaments setting
// overrides it at runtime; the scheduler already closes showcase events when they are off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const server = read('./index.js');
const admin = read('../src/pages/Admin.tsx');

test('the showcase switch reads the setting, falling back to the env var', () => {
  assert.match(server, /const SHOWCASE_ENV_DEFAULT = process\.env\.GGPOKER_SHOWCASE_TOURNAMENTS === '1';/);
  assert.match(server, /const showcaseEnabled = \(\) => getSetting\(SHOWCASE_SETTING, SHOWCASE_ENV_DEFAULT\) === true;/);
  assert.doesNotMatch(server, /SHOWCASE_ENABLED/);
  assert.match(server, /if \(showcaseEnabled\(\)\) keepShowcaseTournaments\(\);\s*else closeShowcaseTournaments\(\);/);
});

test('the settings API shows the effective value and only accepts true or false', () => {
  assert.match(server, /out\[SHOWCASE_SETTING\] \?\?= SHOWCASE_ENV_DEFAULT;/);
  assert.match(server, /if \(SHOWCASE_SETTING in b && typeof b\[SHOWCASE_SETTING\] !== 'boolean'\) \{/);
});

test('the admin settings page has a checkbox for it, not a free-text field', () => {
  assert.match(admin, /checked=\{settings\.showcase_tournaments === true\} onChange=\{e => setSettings\(\{ \.\.\.settings, showcase_tournaments: e\.target\.checked \}\)\}/);
  assert.match(admin, /k !== 'showcase_tournaments'/);
});
