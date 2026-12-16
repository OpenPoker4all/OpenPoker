import test from 'node:test';
import assert from 'node:assert/strict';
import { useSamsungPaint } from '../src/lib/browserColors.ts';

test('only Samsung browser tabs can opt into original-color painting', () => {
  const samsung = 'Mozilla/5.0 (Linux; Android 10; K) SamsungBrowser/30.0 Chrome/143.0.0.0';
  assert.equal(useSamsungPaint(samsung, true, false), true);
  assert.equal(useSamsungPaint(samsung, false, false), false);
  assert.equal(useSamsungPaint(samsung, true, true), false);
  assert.equal(useSamsungPaint('Chrome/143.0.0.0', true, false), false);
});

test('browser artwork preserves SVG proportions and caps decorative backing stores', async () => {
  const { artworkSize } = await import('../src/lib/browserColors.ts');
  assert.deepEqual(artworkSize(400, 720, 3), [800, 1440]);
  assert.deepEqual(artworkSize(360, 112, 2), [720, 224]);
  assert.deepEqual(artworkSize(4096, 2048, 2), [1440, 720]);
  assert.equal(artworkSize(0, 10, 1), null);
});

test('the published Gamingo catalog protects the hero, lazy covers and play button', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/components/GamingoFreePlay.tsx', import.meta.url), 'utf8');
  assert.ok(/<ProtectedImage className="gg-hero-art"/.test(source));
  assert.ok(/<ProtectedImage src=\{cover\}.*loading="lazy".*onError=/.test(source));
  assert.ok(source.includes('<GoldSurfaceLabel>▶ Play'));
});

test('Samsung browser prize amounts remain readable without clipped gradients', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../src/components/browser-surface.css', import.meta.url), 'utf8');
  assert.ok(/\.me:has\(\.browser-image\) \.me-prize b\s*\{\s*background: none; color: #fff3cc;/.test(css));
});

test('Casino featured selectors size the Samsung canvas like the original cover', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/game-lobbies.css', import.meta.url), 'utf8');
  assert.match(css, /\.gg-picks :is\(img, canvas\.browser-image\)\s*\{[^}]*width:100%; height:100%; object-fit:cover/);
});
