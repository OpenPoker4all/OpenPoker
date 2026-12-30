// The downloadable player app: always live, updates itself, and never leaves a blank window.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';

const require = createRequire(import.meta.url);
const { readPlayerBuild, createShellUpdater, isUnavailable } = require('../electron/release.cjs');
const { applyAppCspHeaders } = require('../electron/origin.cjs');
const { profilePath } = require('../electron/profile.cjs');
const LIVE = 'https://club.example';

/** main.cjs started the way a packaged app starts it, with this package.json beside it. */
function start(manifest, env = {}) {
  const entry = fileURLToPath(new URL('../electron/main.cjs', import.meta.url));
  const realRequire = createRequire(entry);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'player-app-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(manifest));
  const app = Object.assign(new EventEmitter(), {
    setName() {}, getPath: () => '/unused', setPath() {}, commandLine: { appendSwitch() {} },
    requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}),
  });
  const handlers = {};
  const electron = {
    app, BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] }, autoUpdater: new EventEmitter(), shell: { openExternal() {} },
    ipcMain: { handle: (name, handler) => { handlers[name] = handler; } },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 25, width: 1440, height: 815 } }) },
  };
  const load = (id) => (id === 'electron' ? electron : id === 'node:fs' ? { mkdirSync() {} } : realRequire(id));
  compileFunction(fs.readFileSync(entry, 'utf8'), ['require', '__dirname', 'process'])(load, path.join(root, 'electron'), { env, platform: 'darwin' });
  const contents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler(handler) { this.open = handler; }, isDestroyed: () => false,
    session: { setPermissionRequestHandler() {} }, loaded: [],
    async loadFile(file) { this.loaded.push(path.basename(file)); },
    async loadURL(url) { this.loaded.push(url); },
  });
  app.emit('web-contents-created', {}, contents);
  return { handlers, contents };
}

const FEED = 'https://updates.example/mac.json';
const release = { commit: 'abc', serverUrl: LIVE, updateFeed: FEED, sourceRepository: 'https://source.example' };
const PLAYER = { productName: 'Club Poker', version: '1.2.0', desktopRelease: release };

test('only a marked package is a player build', () => {
  const file = (data) => {
    const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'player-pkg-')), 'package.json');
    fs.writeFileSync(target, JSON.stringify(data));
    return target;
  };
  assert.deepEqual(readPlayerBuild(file(PLAYER)), { name: 'Club Poker', version: '1.2.0', ...release });
  assert.equal(readPlayerBuild(file({ version: '1.1.0' })), null);
  assert.equal(readPlayerBuild('/missing/package.json'), null);
  assert.throws(() => readPlayerBuild(file({ ...PLAYER, desktopRelease: { ...release, serverUrl: 'http://plain.example' } })), /https/);
  assert.equal(readPlayerBuild(path.resolve(import.meta.dirname, '../package.json')), null, 'a developer copy runs its own server');
});

test('a player build opens its own site whatever the environment says', async () => {
  const { contents, handlers } = start(PLAYER, { GGPOKER_SERVER_URL: 'https://elsewhere.example', GGPOKER_DEV: '1' });
  assert.equal(contents.open({ url: `${LIVE}/#/table/1` }).action, 'allow');
  assert.equal(contents.open({ url: 'https://elsewhere.example/' }).action, 'deny');
  assert.deepEqual(await handlers['update:status'](), { outdated: false });
  assert.equal(await handlers['update:apply'](), false, 'nothing is installed before it is downloaded');
});

test('a page that cannot load is replaced by the retry page', () => {
  const { contents, handlers } = start(PLAYER);
  contents.emit('did-fail-load', {}, -106, 'offline', `${LIVE}/`, true);
  handlers['win:retry']({ sender: contents });
  handlers['win:retry']({ sender: contents });
  contents.emit('did-navigate', {}, `${LIVE}/#/lobby`, 502);
  assert.deepEqual(contents.loaded, ['offline.html', `${LIVE}/`, 'offline.html'], 'one retry per failure');
  contents.emit('did-fail-load', {}, -3, 'aborted', `${LIVE}/`, true);
  contents.emit('did-fail-load', {}, -106, 'offline', `${LIVE}/frame`, false);
  contents.emit('did-navigate', {}, `${LIVE}/`, 200);
  assert.equal(contents.loaded.length, 3);
});

test('only failures of the app itself count as unavailable', () => {
  const page = { url: `${LIVE}/`, appUrl: LIVE };
  assert.equal(isUnavailable({ ...page, httpStatus: 404 }), true, 'the proxy while the site restarts');
  assert.equal(isUnavailable({ ...page, httpStatus: 304 }), false);
  assert.equal(isUnavailable({ ...page, url: 'https://elsewhere.example/', errorCode: -106 }), false);
  assert.equal(isUnavailable({ ...page, url: 'file:///offline.html', errorCode: -6 }), false, 'the retry page never replaces itself');
});

test('an update downloads once, waits for the player and then restarts', () => {
  const calls = [];
  const autoUpdater = Object.assign(new EventEmitter(), {
    setFeedURL: (feed) => calls.push(feed), checkForUpdates: () => calls.push('check'), quitAndInstall: () => calls.push('install'),
  });
  const updater = createShellUpdater({ autoUpdater, version: '1.2.0', feed: FEED, log() {} });
  updater.start();
  assert.deepEqual(calls, [{ url: FEED, serverType: 'json' }, 'check']);
  autoUpdater.emit('error', new Error('offline'));
  assert.deepEqual(updater.status(), { outdated: false });
  assert.equal(updater.apply(), false);
  autoUpdater.emit('update-downloaded', {}, '', '1.3.0');
  assert.deepEqual(updater.status(), { outdated: true, app: true, local: { version: '1.2.0', build: 'app' }, live: { version: '1.3.0', build: 'app' } });
  assert.equal(updater.apply(), true);
  assert.equal(calls.at(-1), 'install');
});

test('an unsigned copy that cannot update still starts', () => {
  const autoUpdater = Object.assign(new EventEmitter(), { setFeedURL() { throw new Error('not signed'); } });
  const updater = createShellUpdater({ autoUpdater, version: '1.2.0', feed: FEED, log() {} });
  assert.doesNotThrow(() => updater.start());
  assert.deepEqual(updater.status(), { outdated: false });
});

test('the update button names the new app version', async () => {
  const { updateTitle } = await import('../src/lib/desktopUpdate.ts');
  assert.equal(updateTitle({ outdated: true, app: true, live: { version: '1.3.0', build: 'app' } }), 'Version 1.3.0 is ready. Update restarts the app.');
});

test('a player build keeps the live site policy but never goes without one', () => {
  const sent = { 'content-security-policy': ["default-src 'self'"] };
  assert.equal(applyAppCspHeaders(sent, `${LIVE}/`, LIVE, 'built-in', true), sent);
  assert.deepEqual(applyAppCspHeaders({}, `${LIVE}/`, LIVE, 'built-in', true), { 'Content-Security-Policy': ['built-in'] });
  assert.deepEqual(applyAppCspHeaders(sent, `${LIVE}/`, LIVE, 'built-in'), { 'Content-Security-Policy': ['built-in'] });
});

test('a player build has its own profile', () => {
  assert.equal(profilePath('/data', undefined, 'Club Poker'), path.join('/data', 'Club Poker'));
  assert.equal(profilePath('/data', undefined), path.join('/data', 'DanGG'));
});

test('the update feed offers nothing, or a complete release from this repository', () => {
  const read = (file) => JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../desktop', file), 'utf8'));
  const feed = read('updates/mac.json');
  const operator = read('operator.json');
  assert.match(feed.currentRelease, /^\d+\.\d+\.\d+$/);
  for (const { version, updateTo } of feed.releases) {
    assert.equal(updateTo.version, version);
    assert.equal(updateTo.url, `${operator.sourceRepository}/releases/download/desktop-v${version}/${operator.name}-${version}-mac.zip`);
    assert.match(updateTo.sha256, /^[0-9a-f]{64}$/);
    assert.ok(updateTo.size > 0);
  }
  if (feed.releases.length) assert.ok(feed.releases.some(({ version }) => version === feed.currentRelease));
});
