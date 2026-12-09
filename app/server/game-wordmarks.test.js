// Game wordmarks: every game tab (not Home) has a lettered SVG logo, the label stays as the
// accessible name and the phone's text, and the desktop CSS is loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const mark = read('../src/components/GameWordmark.tsx');
const header = read('../src/components/AppHeader.tsx');
const css = read('../src/desktop-game-wordmarks.css');
const main = read('../src/main.tsx');

const GAMES = ['aof', 'rush', 'holdem', 'plo', 'short', 'spin', 'battle'];

function markBlock(key) {
  const start = mark.indexOf(`\n  ${key}: {`);
  assert.ok(start > 0, `wordmark for ${key}`);
  const next = mark.indexOf('\n  },', start);
  return mark.slice(start, next);
}

test('every game tab has a wordmark and Home does not', () => {
  for (const key of GAMES) markBlock(key);
  assert.ok(!/\n {2}home: \{/.test(mark));
  for (const key of GAMES) assert.match(header, new RegExp(`key: '${key}'`));
});

test('each wordmark spells its game and every run has a fixed length inside its width', () => {
  const words = { aof: ['ALL-IN', 'FOLD'], rush: ['FAST', 'FOLD'], holdem: ["HOLD'EM"], plo: ['PLO'], short: ['SHORT', 'DECK'], spin: ['JACKPOT', 'SNG'], battle: ['BATTLE', 'ROYALE'] };
  for (const key of GAMES) {
    const block = markBlock(key);
    for (const w of words[key]) assert.ok(block.includes(w), `${key} spells ${w}`);
    const width = Number(/width: (\d+)/.exec(block)[1]);
    const runs = [...block.matchAll(/x: ([\d.]+), y: [\d.]+, size: [\d.]+, len: ([\d.]+)[^}]*?(anchor: 'middle')?\s*\}/g)];
    assert.ok(runs.length > 0, `${key} has text runs`);
    for (const [, x, len, middle] of runs) {
      const left = middle ? Number(x) - Number(len) / 2 : Number(x);
      assert.ok(left >= 0 && left + Number(len) <= width, `${key} run fits (${left}..${left + Number(len)} of ${width})`);
    }
  }
});

test('gradient ids are unique per instance and the logo is hidden from screen readers', () => {
  assert.match(mark, /useId\(\)/);
  assert.match(mark, /aria-hidden="true"/);
  assert.match(header, /aria-label=\{t\.label\}/);
  assert.match(header, /<GameWordmark game=\{t\.key\} \/>/);
  assert.match(header, /className="mode-tab-label"/);
});

test('desktop CSS swaps the label for the logo and the phone keeps the text', () => {
  assert.match(main, /import '\.\/desktop-game-tabs\.css';\nimport '\.\/desktop-game-wordmarks\.css';/);
  assert.match(css, /^\.mode-tab-mark \{ display: none; \}/m);
  assert.match(css, /@media \(min-width: 761px\) \{[\s\S]*\.mode-tab-label \{ display: none; \}/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});
