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

test('the boot page, version check and reveal video open on the coin reveal first frame', () => {
  assert.ok(fs.existsSync(path.join(root, 'public/assets/brand/dangg-intro-first.webp')));
  for (const file of ['index.html', 'src/components/VersionGate.tsx', 'src/components/splash/LoadingScreen.tsx']) {
    assert.match(read(file), /\/assets\/brand\/dangg-intro-first\.webp/);
  }
  for (const file of ['index.html', 'src/components/VersionGate.tsx']) {
    assert.doesNotMatch(read(file), /<img[^>]+openpoker-intro\.png/, `${file} must not show the OpenPoker poster before the reveal`);
  }
  assert.match(read('src/components/splash/LoadingScreen.tsx'), /poster=\{INTRO_FIRST_FRAME\}/);
});

test('the OpenPoker poster follows the reveal in the React loader', () => {
  assert.match(read('src/components/splash/LoadingScreen.tsx'), /\/assets\/brand\/openpoker-intro\.png/);
  assert.match(read('index.html'), /object-fit:contain/);
});

test('the boot placeholder is static and does not hold startup on a timer', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /setTimeout|setInterval|animation:/);
});
