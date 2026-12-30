// A first visit: what is downloaded before the first tap, and honest numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { shownBets } from '../src/lib/tablePrefs.ts';
import { withPlayedVpip } from '../src/game/seatVpip.ts';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('no sound file downloads before it is needed, and a table fetches its own cues once', () => {
  const made = [];
  class Audio { preload = ''; src = ''; loads = 0; paused = true; constructor(src = '') { this.src = src; made.push(this); } load() { this.loads += 1; } pause() {} play() { this.paused = false; return Promise.resolve(); } canPlayType() { return 'probably'; } }
  const source = read('src/lib/sound.ts').replace(/^import .*;$/gm, '').replace('export const sound =', 'globalThis.sound =');
  const context = vm.createContext({ Audio, localStorage: { getItem: () => null, setItem() {} }, savedVolume: () => 0.7, VOLUME_KEY: 'v', CHANNEL_VOLUMES_KEY: 'm', DEFAULT_CHANNEL_VOLUMES: {}, LOBBY_MUSIC_BASE_VOLUME: 0.045, subscribePrefs() {}, parseChannelVolumes: () => ({}), mixedVolume: (v) => v, lobbyMusicSrc: () => '/m.ogg' });
  vm.runInContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText, context);
  const { sound } = context;
  sound.preload();
  assert.ok(made.length > 30);
  assert.ok(made.every((audio) => audio.preload === 'none' && audio.loads === 0));
  sound.warm('table'); sound.warm('table');
  assert.equal(sound.cache.get('deal').loads, 1);
  assert.equal(sound.cache.get('voiceAllIn').preload, 'auto');
  assert.equal(sound.cache.get('tournamentWin').loads, 0);
});

test('a browser tab does not ask for the music before the first tap', () => {
  assert.match(read('src/lib/store.tsx'), /if \(\(window as any\)\.ggDesktop \|\| isStandalone\(\) \|\| navigator\.userActivation\?\.hasBeenActive\) sound\.startMusic\(\);/);
});

test('operator pages are not part of the player download', () => {
  const app = read('src/App.tsx');
  assert.doesNotMatch(app, /from '\.\/pages\/Admin'/);
  assert.match(app, /lazyPage\(\(\) => import\('\.\/pages\/Admin'\)/);
  assert.match(read('src/lib/lazyPage.tsx'), /ensureCurrentVersion\(\)/, 'a page file removed by a release reloads into the new build');
});

test('the startup mark stays small', () => {
  assert.ok(fs.statSync(new URL('../public/assets/brand/openplayers-monogram.webp', import.meta.url)).size < 40_000);
});

test('the interface font ships with the app, with its licence', () => {
  assert.match(read('src/fonts.css'), /font-family: 'Roboto'[\s\S]*roboto-latin\.woff2/);
  assert.match(read('src/main.tsx'), /import '\.\/fonts\.css';\nimport '\.\/styles\.css';/);
  assert.match(read('../THIRD-PARTY-NOTICES.txt'), /=== Roboto [\s\S]*SIL OPEN FONT LICENSE/i);
});

test('the notification badge shows the real unread count, not a fixed 3', () => {
  assert.match(read('src/pages/Lobby.tsx'), /<TitleBar online=\{online\} unread=\{user \? dmUnread : 0\}/);
});

test('players without a VPIP yet have no badge', () => {
  assert.deepEqual(withPlayedVpip({ New: 0, Ann: 40, Bad: 'x' }), { Ann: 40 });
});

test('a short stack gets one Max shortcut instead of three labels for the same all-in', () => {
  const open = { pot: 750, currentBet: 500, bb: 500 };
  assert.deepEqual(shownBets([2, 3, 'pot'], true, open, 500, 50_000), [2, 3, 'pot'], 'a deep stack keeps its own shortcuts');
  assert.deepEqual(shownBets([2, 3, 'pot'], true, open, 500, 1200), [2, 'max', null]);
  assert.deepEqual(shownBets([50, 100, 'max'], false, { pot: 1000, currentBet: 0, bb: 500 }, 0, 400), [null, null, 'max']);
  assert.deepEqual(shownBets([50, 75, 'pot'], false, { pot: 1000, currentBet: 0, bb: 500 }, 0, 1000), [50, 75, 'pot'], 'a pot-limit ceiling is still called Pot');
});

test('a browser tab shows no window buttons that do nothing', () => {
  assert.match(read('src/components/TitleBar.tsx'), /\(window as any\)\.ggDesktop && <div className="traffic">/);
});
