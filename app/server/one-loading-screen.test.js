// Boot and version checks show the OP mark on black; the logo reveal and Dan's card follow.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test("Android's splash uses the loading screen's colour, not a green-black", () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.background_color, '#070507');
  assert.equal(manifest.theme_color, '#070507');
  assert.match(read('index.html'), /<meta name="theme-color" content="#070507" \/>/);
});

test('startup surfaces use the supplied OpenPlayers artwork', () => {
  for (const [file, asset] of [['index.html','openplayers-monogram.webp'], ['src/components/VersionGate.tsx','openplayers-monogram.webp'], ['src/components/splash/LoadingScreen.tsx','openplayers-wordmark.png'], ['src/components/splash/LoadingScreen.tsx','openpoker-intro-card.webp']]) {
    assert.ok(read(file).includes('/assets/brand/' + asset));
    assert.ok(fs.existsSync(path.join(root, 'public/assets/brand', asset)));
  }
});

test('the boot placeholder is static and does not hold startup on a timer', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /setTimeout|setInterval|animation:/);
});

test('the boot mark and app icons sit on the same near-black as the logo reveal', () => {
  const html = read('index.html');
  assert.match(html, /\.boot-shell\{[^}]*background:#070507/);
  assert.match(read('src/loading-screen.css'), /\.ls \{[^}]*background: #070507;/);
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepEqual(manifest.icons.map((icon) => icon.src), ['/pwa/op-192.png', '/pwa/op-512.png', '/pwa/op-maskable-512.png']);
  assert.match(html, /rel="apple-touch-icon" href="\/pwa\/op-apple-touch\.png"/);
});
