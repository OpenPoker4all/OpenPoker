// The always-on showcase tournaments were env-only (GGPOKER_SHOWCASE_TOURNAMENTS), so turning
// them off meant a redeploy. The env var is now the default and the showcase_tournaments setting
// overrides it at runtime; the scheduler already closes showcase events when they are off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startServer } from './test-helpers.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const server = read('./index.js');
const settingsPage = read('../src/components/admin/AdminGameSettings.tsx');

test('the showcase switch reads the setting, falling back to the env var', () => {
  assert.match(server, /const SHOWCASE_ENV_DEFAULT = process\.env\.GGPOKER_SHOWCASE_TOURNAMENTS === '1';/);
  assert.match(server, /const showcaseEnabled = \(\) => getSetting\(SHOWCASE_SETTING, SHOWCASE_ENV_DEFAULT\) === true;/);
  assert.doesNotMatch(server, /SHOWCASE_ENABLED/);
  assert.match(server, /if \(showcaseEnabled\(\)\) keepShowcaseTournaments\(\);\s*else closeShowcaseTournaments\(\);/);
});

test('the settings API shows the effective value and only accepts true or false', async () => {
  const srv = await startServer({ env: { GGPOKER_SHOWCASE_TOURNAMENTS: '' } });
  try {
    const token = await srv.login('admin', 'admin123');
    const post = (body) => srv.post('/api/admin/settings', { token, body });
    const current = async () => (await srv.get('/api/admin/settings', { token })).data.settings.showcase_tournaments;
    assert.equal(await current(), false);
    assert.equal((await post({ showcase_tournaments: 'true' })).status, 400);
    assert.equal((await post({ showcase_tournaments: true })).status, 200);
    assert.equal(await current(), true);
  } finally { await srv.stop(); }
});

test('the admin settings page has a checkbox for it, not a free-text field', () => {
  assert.match(settingsPage, /checkbox\('showcase_tournaments', 'Run the always-on showcase tournaments/);
});
