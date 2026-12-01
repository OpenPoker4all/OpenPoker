// Boot and version checks open on the coin reveal; the OpenPoker poster follows it.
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
  for (const [file, asset] of [['index.html','openplayers-monogram.png'], ['src/components/VersionGate.tsx','openplayers-monogram.png'], ['src/components/splash/LoadingScreen.tsx','openplayers-wordmark.png']]) {
    assert.ok(read(file).includes('/assets/brand/' + asset));
    assert.ok(fs.existsSync(path.join(root, 'public/assets/brand', asset)));
  }
});

test('the boot placeholder is static and does not hold startup on a timer', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /setTimeout|setInterval|animation:/);
});
