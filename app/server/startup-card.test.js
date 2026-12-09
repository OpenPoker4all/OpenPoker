// SPDX-License-Identifier: AGPL-3.0-only
// The startup card: its seconds and images are set in the admin's Branding section and read by the loading screen.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './test-helpers.js';
import { BRAND_SLOTS, STARTUP_CARD_SECONDS, isValidStartupCardSeconds, startupCardSeconds } from './startup-card.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const PNG = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');

let srv;
let adminToken;
before(async () => {
  srv = await startServer();
  adminToken = await srv.login('admin', 'admin123');
});
after(async () => { await srv.stop(); });

test('the card stays 5 seconds unless an admin sets 3 to 15 whole seconds', () => {
  assert.equal(STARTUP_CARD_SECONDS.fallback, 5);
  assert.equal(startupCardSeconds(() => 8), 8);
  for (const broken of [2, 16, 4.5, '6', null]) assert.equal(startupCardSeconds(() => broken), 5, String(broken));
  assert.ok(isValidStartupCardSeconds(3) && isValidStartupCardSeconds(15));
  assert.ok(!isValidStartupCardSeconds(0) && !isValidStartupCardSeconds(20));
  assert.deepEqual(BRAND_SLOTS, ['logo', 'promo', 'intro', 'introWide']);
});

test('the brand feed carries the card seconds, and admins can change them within 3 to 15', async () => {
  assert.equal((await srv.get('/api/brand')).data.introSeconds, 5);
  const bad = await srv.post('/api/admin/settings', { token: adminToken, body: { startup_card_seconds: 30 } });
  assert.equal(bad.status, 400);
  const ok = await srv.post('/api/admin/settings', { token: adminToken, body: { startup_card_seconds: 7 } });
  assert.equal(ok.status, 200);
  assert.equal((await srv.get('/api/brand')).data.introSeconds, 7);
});

test('admins upload and remove the phone and wide startup cards', async () => {
  for (const slot of ['intro', 'introWide']) {
    const up = await srv.post('/api/admin/brand', { token: adminToken, body: { slot, dataUrl: PNG } });
    assert.equal(up.status, 200, slot);
    const url = (await srv.get('/api/brand')).data[slot];
    assert.match(url, new RegExp(`^/api/brand/${slot}\\?v=`));
    assert.equal((await srv.get(url)).status, 200);
    assert.equal((await srv.del(`/api/admin/brand/${slot}`, { token: adminToken })).status, 200);
    assert.equal((await srv.get('/api/brand')).data[slot], undefined);
  }
  assert.equal((await srv.post('/api/admin/brand', { body: { slot: 'intro', dataUrl: PNG } })).status, 401);
  assert.equal((await srv.del('/api/admin/brand/anything', { token: adminToken })).status, 400);
});

test('the loading screen shows the admin card full screen, with the wide card on wide screens', () => {
  const app = read('src/App.tsx');
  assert.match(app, /card=\{brand\.intro\} cardWide=\{brand\.introWide\} cardMs=\{brand\.introSeconds \* 1000\}/);
  const screen = read('src/components/splash/LoadingScreen.tsx');
  assert.match(screen, /FILL_TALL_MAX = 0\.6;/);
  assert.match(screen, /FILL_WIDE_MIN = 1\.45;/);
  assert.match(screen, /if \(aspect <= FILL_TALL_MAX\) return \{ src: card, fill: true \};/);
  assert.match(screen, /if \(cardWide && aspect >= FILL_WIDE_MIN\) return \{ src: cardWide, fill: true \};/);
  assert.match(screen, /return \{ src: cardWide && aspect >= 1 \? cardWide : card, fill: false \};/);
  const css = read('src/loading-screen.css');
  assert.match(css, /\.ls-card \{ position: absolute; inset: 0;[^}]*object-fit: cover;/);
  assert.match(css, /\.ls-card--whole \{ object-fit: contain; \}/);
  const admin = read('src/pages/Admin.tsx');
  assert.match(admin, /slot: 'intro', title: 'Startup card · phones'.*1080×2340/);
  assert.match(admin, /slot: 'introWide', title: 'Startup card · tablets and desktop'.*1920×1080/);
  assert.match(admin, /<StartupCardSeconds \/>/);
});
