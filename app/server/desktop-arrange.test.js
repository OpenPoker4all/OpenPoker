// Desktop app: Tile and Cascade move every open table, and the table waiting for you comes to the front.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFunction } from 'node:vm';

const ORIGIN = 'https://lobby.example';
const AREA = { x: 0, y: 25, width: 1920, height: 1055 };

function desktop(platform = 'darwin', area = AREA) {
  const entry = fileURLToPath(new URL('../electron/main.cjs', import.meta.url));
  const require = createRequire(entry);
  const app = Object.assign(new EventEmitter(), {
    setName() {}, getPath: () => '/unused', setPath() {},
    requestSingleInstanceLock: () => true, whenReady: () => new Promise(() => {}),
    dock: { bounces: 0, bounce() { this.bounces += 1; } },
  });
  const windows = [];
  let focused = null;
  /** Back to front, as the windows are stacked on screen. */
  let stack = [];
  const raise = (win) => { stack = [...stack.filter((other) => other !== win), win]; };
  class BrowserWindow extends EventEmitter {
    static getAllWindows = () => windows.filter((w) => !w.destroyed);
    static getFocusedWindow = () => focused;
    static fromId = (id) => windows.find((w) => w.id === id) ?? null;
    static fromWebContents = (contents) => windows.find((w) => w.webContents === contents) ?? null;
  }
  const open = (hash) => {
    const win = Object.assign(new BrowserWindow(), {
      id: windows.length + 1, destroyed: false, bounds: { x: 80, y: 60, width: 1100, height: 760 }, minimized: false, moves: 0,
      fullScreen: false, flashes: [],
      webContents: { getURL: () => `${ORIGIN}/#${hash}` },
      isDestroyed() { return this.destroyed; }, isFullScreen() { return this.fullScreen; }, isMaximized: () => false,
      // As in the app: leaving full screen is animated, and the window only takes new bounds once it is over.
      setFullScreen(on) { this.leaving = !on; },
      flashFrame(on) { this.flashes.push(on); },
      isMinimized() { return this.minimized; }, restore() { this.minimized = false; }, show() {}, moveTop() { raise(this); },
      least: { width: 0, height: 0 },
      setMinimumSize(width, height) { this.least = { width, height }; }, getBounds() { return this.bounds; },
      // As in the app: a window never takes a size below its minimum, whatever it is asked for.
      setBounds(next) {
        if (this.leaving) return;
        this.bounds = { ...next, width: Math.max(next.width, this.least.width), height: Math.max(next.height, this.least.height) };
        this.moves += 1;
      },
      focus() { focused = this; raise(this); this.emit('focus'); },
    });
    windows.push(win);
    app.emit('browser-window-created', {}, win);
    return win;
  };
  const handlers = {};
  const electron = {
    app, BrowserWindow, shell: { openExternal() {} },
    ipcMain: { handle: (name, handler) => { handlers[name] = handler; } },
    screen: { getDisplayMatching: () => ({ workArea: area }), getPrimaryDisplay: () => ({ workArea: area }) },
  };
  const load = (id) => (id === 'electron' ? electron : id === 'node:fs' ? { mkdirSync() {} } : require(id));
  compileFunction(readFileSync(entry, 'utf8'), ['require', '__dirname', 'process'])(
    load, dirname(entry), { env: { GGPOKER_SERVER_URL: ORIGIN }, platform },
  );
  const from = (win) => ({ sender: win.webContents });
  return {
    app, open, handlers, from,
    focus: (win) => { focused = win; },
    focused: () => focused,
    onTop: () => stack[stack.length - 1] ?? null,
    order: () => [...stack],
    leaveApp: (win) => { focused = null; app.emit('browser-window-blur', {}, win); },
    click: (win, from) => { focused = win; raise(win); if (from) app.emit('browser-window-blur', {}, from); win.emit('focus'); app.emit('browser-window-focus', {}, win); },
    leftFullScreen: (win) => { win.fullScreen = false; win.leaving = false; win.emit('leave-full-screen'); },
    close: (win) => { win.destroyed = true; if (focused === win) focused = null; win.emit('closed'); },
  };
}

const covers = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('Tile lays every open table side by side on the screen and leaves the lobby alone', async () => {
  const d = desktop();
  const lobby = d.open('/');
  const tables = [d.open('/table/a'), d.open('/table/b'), d.open('/table/c'), d.open('/table/d')];
  assert.equal(await d.handlers['win:arrange'](d.from(tables[0]), 'tile'), 4);
  assert.equal(lobby.moves, 0);
  for (const [i, a] of tables.entries()) {
    assert.ok(a.bounds.x >= AREA.x && a.bounds.y >= AREA.y && a.bounds.x + a.bounds.width <= AREA.x + AREA.width && a.bounds.y + a.bounds.height <= AREA.y + AREA.height);
    for (const b of tables.slice(i + 1)) assert.ok(!covers(a.bounds, b.bounds), 'tiled tables do not cover each other');
  }
  assert.equal(tables.reduce((sum, t) => sum + t.bounds.width * t.bounds.height, 0), AREA.width * AREA.height, 'the tables fill the screen');
});

test('Cascade steps each table down and right, and anything else asks for tiles', async () => {
  const d = desktop();
  const tables = [d.open('/table/a'), d.open('/table/b'), d.open('/table/c')];
  await d.handlers['win:arrange'](d.from(tables[0]), 'cascade');
  assert.ok(tables[1].bounds.x > tables[0].bounds.x && tables[1].bounds.y > tables[0].bounds.y);
  assert.ok(tables[2].bounds.x > tables[1].bounds.x && tables[2].bounds.y > tables[1].bounds.y);
  assert.equal(d.focused(), tables[2], 'the last table is on top of the stack');
  await d.handlers['win:arrange'](d.from(tables[0]), 'anything');
  assert.ok(!covers(tables[0].bounds, tables[1].bounds));
});

test('the table where it is your turn comes to the front', () => {
  const d = desktop();
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  d.focus(first);
  d.handlers['table:turn'](d.from(second), true);
  assert.equal(d.focused(), second);
});

test('a table you are already acting on is never pushed behind another one', () => {
  const d = desktop();
  const [first, second, third] = [d.open('/table/a'), d.open('/table/b'), d.open('/table/c')];
  d.focus(first);
  d.handlers['table:turn'](d.from(first), true);
  d.handlers['table:turn'](d.from(second), true);
  d.handlers['table:turn'](d.from(third), true);
  assert.equal(d.focused(), first, 'still on the table being played');
  d.handlers['table:turn'](d.from(first), false);
  assert.equal(d.focused(), second, 'then the table that has waited longest');
  d.handlers['table:turn'](d.from(second), false);
  assert.equal(d.focused(), third);
});

test('a minimized table that needs you is restored', () => {
  const d = desktop();
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  d.focus(first);
  second.minimized = true;
  d.handlers['table:turn'](d.from(second), true);
  assert.equal(second.minimized, false);
  assert.equal(d.focused(), second);
});

test('while you are in another app the table asks for attention and does not take the screen', () => {
  const d = desktop();
  const table = d.open('/table/a');
  d.handlers['table:turn'](d.from(table), true);
  assert.equal(d.focused(), null);
  assert.equal(d.app.dock.bounces, 1);
});

test('a closed table no longer waits for you', () => {
  const d = desktop();
  const [first, second, third] = [d.open('/table/a'), d.open('/table/b'), d.open('/table/c')];
  d.focus(first);
  d.handlers['table:turn'](d.from(first), true);
  d.handlers['table:turn'](d.from(second), true);
  d.handlers['table:turn'](d.from(third), true);
  d.close(second);
  d.handlers['table:turn'](d.from(first), false);
  assert.equal(d.focused(), third);
});

test('Tile brings the table that is waiting for you to the front', async () => {
  const d = desktop();
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  d.handlers['table:turn'](d.from(second), true);
  await d.handlers['win:arrange'](d.from(first), 'tile');
  assert.equal(d.focused(), second);
});

test('only a table can call itself to the front', () => {
  const d = desktop();
  const [lobby, table] = [d.open('/'), d.open('/table/a')];
  d.focus(table);
  d.handlers['table:turn'](d.from(lobby), true);
  assert.equal(d.focused(), table, 'the lobby cannot take the screen from a table');
  d.handlers['table:turn'](d.from(table), true);
  d.handlers['table:turn'](d.from(table), false);
  assert.equal(d.focused(), table, 'and nothing was left waiting for it');
});

test('a table that has left for the lobby can still say it no longer waits', () => {
  const d = desktop();
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  d.focus(first);
  d.handlers['table:turn'](d.from(first), true);
  d.handlers['table:turn'](d.from(second), true);
  second.webContents.getURL = () => `${ORIGIN}/#/`;
  d.handlers['table:turn'](d.from(second), false);
  d.handlers['table:turn'](d.from(first), false);
  assert.equal(d.focused(), first, 'the window now on the lobby is not brought forward');
});

test('Tile places a full-screen table once it has left full screen', async () => {
  const d = desktop();
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  second.fullScreen = true;
  await d.handlers['win:arrange'](d.from(first), 'tile');
  assert.equal(second.moves, 0, 'not while it is still leaving full screen');
  d.leftFullScreen(second);
  assert.equal(second.moves, 1);
  assert.ok(!covers(first.bounds, second.bounds));
});

test('on Windows the taskbar button flashes once until the table is looked at', () => {
  const d = desktop('win32');
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  d.handlers['table:turn'](d.from(first), true);
  d.handlers['table:turn'](d.from(second), true);
  assert.deepEqual(first.flashes, [true], 'flashing starts once, however often the tables report');
  assert.equal(d.focused(), null, 'the screen is not taken from the other app');
  first.focus();
  assert.deepEqual(first.flashes, [true, false], 'and stops when the table is in front');
});

const LAPTOP = { x: 0, y: 25, width: 1440, height: 815 };
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('Tile keeps six tables on a laptop screen inside it, none below its smallest size', async () => {
  const d = desktop('darwin', LAPTOP);
  const tables = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => d.open(`/table/${id}`));
  await d.handlers['win:arrange'](d.from(tables[0]), 'tile');
  for (const { bounds } of tables) {
    assert.ok(bounds.width >= 520 && bounds.height >= 380, 'a table stays readable');
    assert.ok(bounds.x >= LAPTOP.x && bounds.y >= LAPTOP.y && bounds.x + bounds.width <= LAPTOP.x + LAPTOP.width && bounds.y + bounds.height <= LAPTOP.y + LAPTOP.height, 'and on the screen');
  }
  assert.equal(new Set(tables.map(({ bounds }) => `${bounds.x},${bounds.y}`)).size, 6, 'each in its own place');
});

test('a screen smaller than a table lets the table shrink to it', async () => {
  const small = { x: 0, y: 0, width: 480, height: 320 };
  const d = desktop('darwin', small);
  const table = d.open('/table/a');
  await d.handlers['win:arrange'](d.from(table), 'tile');
  assert.deepEqual(table.bounds, small);
});

test('Cascade keeps the table waiting for you on top of one that was full screen', async () => {
  const d = desktop();
  const [first, second, third] = [d.open('/table/a'), d.open('/table/b'), d.open('/table/c')];
  second.fullScreen = true;
  d.handlers['table:turn'](d.from(first), true);
  await d.handlers['win:arrange'](d.from(third), 'cascade');
  assert.equal(d.onTop(), first);
  d.leftFullScreen(second);
  assert.equal(second.moves, 1);
  assert.equal(d.onTop(), first, 'the table placed late does not cover the one to act on');
});

test('a turn that moves on while a table leaves full screen decides which table ends on top', async () => {
  const d = desktop();
  const [first, second, third] = [d.open('/table/a'), d.open('/table/b'), d.open('/table/c')];
  second.fullScreen = true;
  d.handlers['table:turn'](d.from(first), true);
  await d.handlers['win:arrange'](d.from(third), 'cascade');
  assert.equal(d.onTop(), first);
  d.handlers['table:turn'](d.from(first), false);
  d.handlers['table:turn'](d.from(third), true);
  d.leftFullScreen(second);
  assert.equal(d.onTop(), third, 'the table that needs you now is not covered by the one that did before');
});

test('a table you are acting on stays on top when another starts waiting during a full-screen exit', async () => {
  const d = desktop();
  const [first, second, third] = [d.open('/table/a'), d.open('/table/b'), d.open('/table/c')];
  second.fullScreen = true;
  d.handlers['table:turn'](d.from(first), true);
  await d.handlers['win:arrange'](d.from(third), 'cascade');
  d.handlers['table:turn'](d.from(third), true);
  d.leftFullScreen(second);
  assert.equal(d.onTop(), first);
});

test('a table opened while another leaves full screen ends on top when it is the one waiting', async () => {
  const d = desktop();
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  second.fullScreen = true;
  await d.handlers['win:arrange'](d.from(first), 'cascade');
  const third = d.open('/table/c');
  d.handlers['table:turn'](d.from(third), true);
  d.leftFullScreen(second);
  assert.equal(d.onTop(), third, 'the tables of the moment are stacked, not the ones open when Cascade was pressed');
});

test('a table opened during a full-screen exit stays under the table that is waiting', async () => {
  const d = desktop();
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  second.fullScreen = true;
  d.handlers['table:turn'](d.from(first), true);
  await d.handlers['win:arrange'](d.from(first), 'cascade');
  d.open('/table/c');
  d.leftFullScreen(second);
  assert.equal(d.onTop(), first);
});

test('with another app in front, a table leaving full screen takes its place and raises no window', async () => {
  const d = desktop();
  const [first, second] = [d.open('/table/a'), d.open('/table/b'), d.open('/table/c')];
  second.fullScreen = true;
  await d.handlers['win:arrange'](d.from(first), 'cascade');
  d.leaveApp(first);
  const [order, moves] = [d.order(), second.moves];
  d.leftFullScreen(second);
  assert.deepEqual(d.order(), order, 'raising a table would lift it above the other app');
  assert.equal(second.moves, moves + 1, 'the window still takes its place');
});

test('on Windows the flashing stops when the table no longer needs you', () => {
  const d = desktop('win32');
  const [first, second] = [d.open('/table/a'), d.open('/table/b')];
  d.handlers['table:turn'](d.from(first), true);
  assert.deepEqual(first.flashes, [true]);
  d.handlers['table:turn'](d.from(first), false);
  assert.deepEqual(first.flashes, [true, false], 'a turn that timed out no longer asks for attention');
  first.focus();
  assert.deepEqual(first.flashes, [true, false], 'and looking at the table later changes nothing');
  d.focus(null);
  d.handlers['table:turn'](d.from(second), true);
  d.handlers['table:turn'](d.from(first), true);
  d.handlers['table:turn'](d.from(first), false);
  assert.deepEqual(second.flashes, [true], 'a table still waiting keeps flashing');
});

test('on Windows, coming back to the app lands on the table that is waiting', async () => {
  const d = desktop('win32');
  const [lobby, table] = [d.open('/'), d.open('/table/a')];
  d.focus(lobby);
  d.leaveApp(lobby);
  await later(250);
  table.minimized = true;
  d.handlers['table:turn'](d.from(table), true);
  assert.equal(d.focused(), null, 'the other app keeps the screen');
  d.click(lobby);
  await later(20);
  assert.equal(table.minimized, false);
  assert.equal(d.focused(), table);
});

test('on Windows, moving between the app\'s own windows does not pull the waiting table back', async () => {
  const d = desktop('win32');
  const [lobby, table] = [d.open('/'), d.open('/table/a')];
  d.focus(lobby);
  d.handlers['table:turn'](d.from(table), true);
  assert.equal(d.focused(), table);
  d.click(lobby, table);
  await later(250);
  assert.equal(d.focused(), lobby, 'the player may look at the lobby while a table waits');
});
