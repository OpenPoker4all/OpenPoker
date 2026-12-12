// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/components/splash/LoadingScreen.tsx'), 'utf8');
const store = fs.readFileSync(path.join(root, 'src/lib/store.tsx'), 'utf8');

test('startup shows the logo, then Dan\'s OpenPoker card, with real connection progress', () => {
  for (const asset of ['openplayers-wordmark.png', 'openplayers-wordmark.webp', 'openpoker-intro-card.webp']) {
    assert.ok(fs.existsSync(path.join(root, 'public/assets/brand', asset)), asset);
    assert.match(source, new RegExp(`/assets/brand/${asset.replace('.', '\\.')}`));
  }
  assert.match(source, /DansiDanutz/);
  assert.match(source, /<progress[^>]+aria-label="Connecting to OpenPlayers"/);
  assert.match(source, /INTRO_READ_MS = 5000/);
  assert.match(source, /type Phase = 'logo' \| 'card' \| 'leaving'/);
});

test('the startup is plain black with a fade, no pixel dissolve or blur flash', () => {
  const css = fs.readFileSync(path.join(root, 'src/loading-screen.css'), 'utf8');
  assert.match(css, /\.ls \{[^}]*background: #070507;/);
  assert.doesNotMatch(source, /<canvas|getContext|backdrop\.webp/);
  assert.doesNotMatch(css, /blur\(|brightness\(|radial-gradient/);
});

test('once the app is ready a tap skips the card', () => {
  assert.match(source, /const skip = \(\) => \{ if \(ready && phase !== 'leaving'\) \{ tapped\.current = true; setPhase\('leaving'\); \} \};/);
  assert.match(source, /onClick=\{skip\}/);
  assert.match(source, /<button type="button" className="ls-skip" ref=\{keepSkipRect\} onClick=\{skip\}>Skip intro/);
});

test('authentication stays independent of the visual introduction timer', () => {
  assert.match(store, /const splashDone = !loading/);
  assert.doesNotMatch(store, /setSplashDone|2100/);
  assert.match(store, /await refreshUser\(3\);\s*if \(getToken\(\)\) markEntered\(\);\s*setLoading\(false\)/);
});
