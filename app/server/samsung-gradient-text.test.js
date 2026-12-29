// Samsung Internet's night filter turns gradient-clipped text nearly black. Every such
// rule must have a generated solid-colour override, and the app must switch it on.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { OUTPUT, PAINT_CLASS, SRC, collectGradientText, renderOverrides, solidColour } from '../tools/samsung-gradient-text.mjs';
import { samsungPaintActive, SAMSUNG_PAINT_CLASS } from '../src/lib/browserColors.ts';

test('the committed Samsung override file covers every gradient-text rule', () => {
  const rules = collectGradientText();
  assert.ok(rules.length >= 40, `expected the existing gradient headings, found ${rules.length}`);
  assert.equal(fs.readFileSync(OUTPUT, 'utf8'), renderOverrides(rules),
    'Run `node tools/samsung-gradient-text.mjs` from app/ and commit src/samsung-gradient-text.css');
});

test('overrides keep the media query of the rule they replace', () => {
  const css = renderOverrides([{ selector: '.a b, html .c', wrappers: ['@media (max-width: 760px)'], body: 'background: linear-gradient(#b8862c, #f8d97c, #fff4c9); background-clip: text', file: 'x.css' }]);
  assert.match(css, /@media \(max-width: 760px\) \{\n {2}\/\* x\.css \*\/\n {2}html\.op-samsung-paint \.a b,\n {2}html\.op-samsung-paint \.c \{/);
  assert.match(css, /-webkit-text-fill-color: #f8d97c !important;/);
});

test('the solid colour is the readable middle of the gradient, never a dark stop', () => {
  assert.equal(solidColour('linear-gradient(100deg, #b8862c 0%, #f8d97c 30%, #fff4c9 45%, #f8d97c 60%, #c9962f 100%)'), '#f8d97c');
  assert.equal(solidColour('linear-gradient(180deg, #fff 30%, #f2d58a)'), '#ffffff');
  assert.equal(solidColour('linear-gradient(#000, #111)'), '#f2c45c');
  assert.equal(solidColour('var(--gold-gradient)'), '#f2c45c');
});

test('only Samsung Internet browser tabs switch the overrides on', () => {
  assert.equal(SAMSUNG_PAINT_CLASS, PAINT_CLASS);
  const samsung = 'Mozilla/5.0 (Linux; Android 15; SM-S926B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0 Mobile Safari/537.36';
  const chrome = 'Mozilla/5.0 (Linux; Android 15; SM-S926B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
  const env = (ua, { browser = true, forced = false, standalone = false } = {}) => ({
    navigator: { userAgent: ua, standalone },
    matchMedia: (q) => ({ matches: q.includes('display-mode: browser') ? browser : q.includes('forced-colors') ? forced : false }),
  });
  assert.equal(samsungPaintActive(env(samsung)), true);
  assert.equal(samsungPaintActive(env(chrome)), false);
  assert.equal(samsungPaintActive(env(samsung, { browser: false })), false, 'the installed app keeps its own colours');
  assert.equal(samsungPaintActive(env(samsung, { forced: true })), false);
  assert.equal(samsungPaintActive(undefined), false);
});

test('the app applies the class before first paint and loads the overrides', () => {
  const main = fs.readFileSync(path.join(SRC, 'main.tsx'), 'utf8');
  assert.match(main, /import '\.\/samsung-gradient-text\.css';/);
  assert.match(main, /markSamsungPaint\(/);
});
