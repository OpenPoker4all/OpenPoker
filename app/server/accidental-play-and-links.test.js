// Space must never place a bet the player did not mean, and lobby shortcuts must open what they name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPlayKeyGate } from '../src/lib/playKeyGate.ts';
import { isConnected } from '../src/lib/connectionCheck.ts';
import { slotMemo } from './slot-memo.js';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const inGame = { closest: (selector) => (selector === '.cg' ? {} : null) };
const outsideGame = { closest: () => null };
const onButton = { closest: () => ({}) };
const space = (target = outsideGame, extra = {}) => ({ code: 'Space', repeat: false, target, ...extra });

test('Space does nothing on a game page the player has not touched', () => {
  assert.equal(createPlayKeyGate().allows(space()), false);
});

test('Space plays once the player has pressed inside the game', () => {
  const gate = createPlayKeyGate();
  gate.press(inGame);
  assert.equal(gate.allows(space()), true);
});

test('a press outside the game does not turn Space on', () => {
  const gate = createPlayKeyGate();
  gate.press(outsideGame);
  assert.equal(gate.allows(space()), false);
});

test('leaving the window turns Space off until the next press', () => {
  const gate = createPlayKeyGate();
  gate.press(inGame);
  gate.leave();
  assert.equal(gate.allows(space()), false);
  gate.press(inGame);
  assert.equal(gate.allows(space()), true);
});

test('other keys, a held Space and focused controls never play', () => {
  const gate = createPlayKeyGate();
  gate.press(inGame);
  assert.equal(gate.allows(space(outsideGame, { code: 'Enter' })), false);
  assert.equal(gate.allows(space(outsideGame, { repeat: true })), false);
  assert.equal(gate.allows(space(onButton)), false);
});

test('the desktop app does not take the keyboard from another app when it opens', () => {
  const main = read('electron/main.cjs');
  assert.doesNotMatch(main, /steal:\s*true/);
  assert.doesNotMatch(main, /setAlwaysOnTop\(true\)/);
});

test('a slot win is recorded in Play Money, not in cents', () => {
  assert.equal(slotMemo('Wild Jungle', 40), 'Slots Wild Jungle win 0.40');
  assert.equal(slotMemo('Disco Cat', 90000), 'Slots Disco Cat win 900.00');
  assert.equal(slotMemo('Wild Jungle', 0), 'Slots Wild Jungle spin');
});

test('both slot routes record wins through slotMemo', () => {
  assert.equal((read('server/index.js').match(/'slots', [^\n]*slotMemo\(/g) ?? []).length, 2);
});

test('shortcuts open the page they name', () => {
  assert.match(read('src/pages/Lobby.tsx'), /navigate\('\/missions'\)\}><span className="ll-mark" \/>Daily Challenge/);
  assert.match(read('src/components/AppHeader.tsx'), /className="jackpot-banner" onClick=\{\(\) => go\('\/ggcare'\)\}/);
  assert.doesNotMatch(read('src/components/TitleBar.tsx'), /aria-label="Connection status" onClick=\{\(\) => navigate\('\/settings'\)\}/);
});

test('the lobby does not offer a Millionaires Club, which has no page', () => {
  assert.doesNotMatch(read('src/pages/Lobby.tsx'), /Millionaires Club/);
});

test('the Presentation page gives the title back when it closes', () => {
  assert.match(read('src/pages/presentation/Presentation.tsx'), /return \(\) => \{ document\.title = previous; \};/);
});

test('the packaged Mac app takes its version from package.json', () => {
  const script = read('../package_app.sh');
  assert.doesNotMatch(script, /CFBundleShortVersionString 1\.0\.0/);
  assert.match(script, /CFBundleShortVersionString \$APP_VERSION/);
});

test('the connection check reports what the server answers', async () => {
  assert.equal(await isConnected(async () => ({ ok: true })), true);
  assert.equal(await isConnected(async () => ({ ok: false })), false);
  assert.equal(await isConnected(async () => { throw new Error('offline'); }), false);
});
