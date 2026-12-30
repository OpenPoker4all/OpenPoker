const { app, autoUpdater, BrowserWindow, ipcMain, Menu, shell, dialog, session, screen } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { URL: NodeURL } = require('node:url');
const { LIVE_URL, readLocalVersion, isOutdated, readMode, writeMode, fetchLiveVersion } = require('./update.cjs');
const { profilePath } = require('./profile.cjs');
const { readPlayerBuild, createShellUpdater, isUnavailable, offlinePageUrl } = require('./release.cjs');
const {
  isAllowedAppUrl,
  isAllowedFrameUrl,
  isAllowedGamingoLaunchUrl,
  isAllowedGamingoRuntimeUrl,
  gamingoReturnTarget,
  isGamingoReturnUrl,
  isGamingoDomain,
  buildAppCsp,
  applyAppCspHeaders,
  guardRedirects,
} = require('./origin.cjs');
const { TABLE_WINDOW, isTableUrl, fitBounds, fitMinimum, tileBounds, cascadeBounds, nextWindowBounds, createTurnQueue } = require('./windows.cjs');
const gameReturnTargets = new WeakMap();
/** The app page each window failed to show, while the retry page stands in for it. */
const unavailablePages = new WeakMap();
// The lobby window as it first opens; it is shrunk to the screen when the screen is smaller.
const MAIN_WINDOW = Object.freeze({ x: 80, y: 60, width: 1200, height: 961, minWidth: 360, minHeight: 640 });


const ROOT = path.join(__dirname, '..');
// The downloaded player app only opens its operator's site, whatever the environment says.
const PLAYER_BUILD = readPlayerBuild(path.join(ROOT, 'package.json'));
const APP_NAME = PLAYER_BUILD?.name ?? 'OpenPlayers';
app.setName(APP_NAME);
const settings = PLAYER_BUILD ? {} : process.env;
// GGPOKER_USER_DATA points a test or second instance at its own profile and database.
const userData = profilePath(app.getPath('appData'), settings.GGPOKER_USER_DATA, PLAYER_BUILD?.name);
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

const DEV = settings.GGPOKER_DEV === '1';
// Once the player presses Update, the app plays on openplayers.live instead of its built-in copy.
const MODE_FILE = path.join(app.getPath('userData'), 'desktop.json');
const ON_LIVE = !DEV && !settings.GGPOKER_SERVER_URL && readMode(MODE_FILE) === 'live';
const REMOTE_SERVER = String(PLAYER_BUILD?.serverUrl || settings.GGPOKER_SERVER_URL || (ON_LIVE ? LIVE_URL : '')).replace(/\/$/, '');
const REMOTE = !DEV && !!REMOTE_SERVER;
if (REMOTE && !/^https?:\/\//.test(REMOTE_SERVER)) {
  throw new Error('GGPOKER_SERVER_URL must start with https:// (or http:// for local testing)');
}
const PORT = Number(settings.GGPOKER_PORT || 5198);
let URL = REMOTE ? REMOTE_SERVER : (DEV ? 'http://localhost:5199' : `http://127.0.0.1:${PORT}`);

if (DEV || settings.GGPOKER_CDP === '1') {
  app.commandLine.appendSwitch('remote-debugging-port', '9333');
}

let win = null;
let gameWin = null;
let creatingGamingoWindow = false;
let serverProc = null;

function buildCsp() {
  return buildAppCsp(URL, REMOTE);
}

function installCsp() {
  if (DEV) return;
  const csp = buildCsp();
  // An installed app outlives many server releases, so it keeps the policy the live site sends.
  const keepServerPolicy = Boolean(PLAYER_BUILD);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: applyAppCspHeaders(details.responseHeaders, details.url, URL, csp, keepServerPolicy) });
  });
}

function waitForListening(child, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let settled = false;
    const cleanup = () => {
      child.stdout.off('data', onData);
      child.off('exit', onExit);
      clearTimeout(timer);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    const onData = (chunk) => {
      buffer += String(chunk);
      const match = buffer.match(/LISTENING (\d+)/);
      if (match) finish(resolve, Number(match[1]));
    };
    const onExit = (code) => finish(reject, new Error(`server exited before listening (code ${code})`));
    const timer = setTimeout(() => finish(reject, new Error('server did not report a listening port')), timeoutMs);
    child.stdout.on('data', onData);
    child.once('exit', onExit);
  });
}

async function startServer() {
  if (DEV || REMOTE) return;
  const dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  serverProc = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PORT: String(PORT),
      GGPOKER_DATA: dataDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (d) => console.log('[server]', String(d).trim()));
  serverProc.stderr.on('data', (d) => console.error('[server]', String(d).trim()));
  try {
    const port = await waitForListening(serverProc);
    URL = `http://127.0.0.1:${port}`;
  } catch (e) {
    try { serverProc.kill(); } catch { /* ignore */ }
    throw e;
  }
}

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    width: MAIN_WINDOW.width,
    height: MAIN_WINDOW.height,
    // On a screen shorter than the window's smallest size, that size would keep it from fitting.
    ...fitMinimum(workArea, MAIN_WINDOW),
    frame: false,
    transparent: false,
    backgroundColor: '#0a0a0b',
    hasShadow: true,
    resizable: true,
    show: true,
    center: true,
    title: APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadURL(URL);
  // A 961 px window on a laptop screen would open with its action buttons below the screen edge.
  win.setBounds(fitBounds(workArea, MAIN_WINDOW));
  win.show();
  win.webContents.on('did-fail-load', (e, code, desc) => console.error('load failed', code, desc));
  win.webContents.on('render-process-gone', (e, d) => console.error('renderer gone', d));
 if (settings.GGPOKER_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
  win.on('closed', () => { win = null; });
}

// Only real web links may leave the app; file:, javascript: and custom schemes are dropped.
function openExternalSafely(url) {
  try {
    const { protocol } = new globalThis.URL(url);
    if (protocol === 'https:' || protocol === 'http:') shell.openExternal(url);
  } catch { /* not a URL */ }
}

// Window controls act on the window that sent them, so a popped-out table closes itself
// rather than the lobby.
const senderWindow = (event) => BrowserWindow.fromWebContents(event.sender);
ipcMain.handle('win:close', (event) => { senderWindow(event)?.close(); });
ipcMain.handle('win:retry', (event) => {
  const url = unavailablePages.get(event.sender);
  if (!url) return;
  unavailablePages.delete(event.sender);
  // A second failure arrives as did-fail-load and brings the retry page back.
  event.sender.loadURL(url).catch(() => {});
});
ipcMain.handle('win:minimize', (event) => { senderWindow(event)?.minimize(); });
ipcMain.handle('win:maximize', (event) => {
  const target = senderWindow(event);
  if (!target) return;
  if (target.isMaximized()) target.unmaximize();
  else target.maximize();
});

/** Every open window that is showing a table, oldest first. */
function tableWindows() {
  return BrowserWindow.getAllWindows()
    .filter((window) => !window.isDestroyed() && window !== gameWin && isTableUrl(window.webContents.getURL()))
    .sort((a, b) => a.id - b.id);
}

/** Options for a window the app opens itself: a table opens table-sized on the next free cascade slot. */
function appWindowOptions(url, opener) {
  const shared = {
    frame: false, transparent: false, backgroundColor: '#0a0a0b', hasShadow: true, title: APP_NAME,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  };
  if (!isTableUrl(url)) {
    return { width: MAIN_WINDOW.width, height: MAIN_WINDOW.height, ...fitMinimum(screen.getPrimaryDisplay().workArea, MAIN_WINDOW), ...shared };
  }
  const owner = BrowserWindow.fromWebContents(opener);
  const display = owner && !owner.isDestroyed() ? screen.getDisplayMatching(owner.getBounds()) : screen.getPrimaryDisplay();
  const bounds = nextWindowBounds(display.workArea, tableWindows().map((window) => window.getBounds()));
  return { ...bounds, ...fitMinimum(display.workArea, TABLE_WINDOW), ...shared };
}

// Turn order across tables: each table window reports when the player must act on it.
const turns = createTurnQueue();
/** With no window of the app focused for this long, the player is in another app. */
const AWAY_AFTER_MS = 150;

/** Tables whose taskbar button is flashing for attention, each with what stops it once the table is looked at. */
const flashing = new WeakMap();

/** The table is in front, or no longer waits: its taskbar button stops flashing. */
function stopAttention(target) {
  const onFocus = flashing.get(target);
  if (!onFocus) return;
  flashing.delete(target);
  if (target.isDestroyed()) return;
  target.removeListener('focus', onFocus);
  target.flashFrame(false);
}

/** The player is in another app: ask for attention, never take the screen from it. */
function askForAttention(target) {
  if (process.platform === 'darwin') {
    app.dock?.bounce('informational');
    return;
  }
  if (flashing.has(target)) return;
  const onFocus = () => stopAttention(target);
  flashing.set(target, onFocus);
  target.flashFrame(true);
  target.once('focus', onFocus);
}

/** Bring the longest-waiting table to the front, unless the player is already acting on the front one. */
function bringForwardWaitingTable() {
  const focused = BrowserWindow.getFocusedWindow();
  const id = turns.next(focused ? focused.id : null);
  if (id == null) return;
  const target = BrowserWindow.fromId(id);
  if (!target || target.isDestroyed()) {
    turns.set(id, false);
    return;
  }
  if (!focused) {
    askForAttention(target);
    return;
  }
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
}

/** Tile or cascade every open table across the screen the asking window is on. Returns how many moved. */
function arrangeTables(mode, anchor) {
  const tables = tableWindows();
  if (!tables.length) return 0;
  const reference = anchor && !anchor.isDestroyed() ? anchor : tables[0];
  const area = screen.getDisplayMatching(reference.getBounds()).workArea;
  // A window is never set smaller than its minimum, so the cells are laid out around that minimum.
  const least = fitMinimum(area, TABLE_WINDOW);
  const cells = mode === 'cascade' ? cascadeBounds(area, tables.length) : tileBounds(area, tables.length, least);
  const waiting = turns.next(null);
  const front = tables.find((table) => table.id === waiting) ?? (mode === 'cascade' ? tables[tables.length - 1] : reference);
  // Later tables lie on earlier ones, and the table to act on lies on all of them.
  const stack = (top, open = tables) => {
    for (const table of [...open.filter((other) => other !== top), top]) {
      if (!table.isDestroyed() && !table.isFullScreen()) table.moveTop();
    }
  };
  // A turn can move on, and a table can open, while a window leaves full screen. The table on top is
  // looked up again at that moment among the tables open then: the one waiting, else the one in use.
  const frontNow = (open) => {
    const focused = BrowserWindow.getFocusedWindow();
    const id = turns.next(focused ? focused.id : null);
    const waitingNow = id == null ? null : open.find((table) => table.id === id);
    if (waitingNow) return waitingNow;
    return focused && open.includes(focused) ? focused : front;
  };
  tables.forEach((table, index) => {
    const place = () => {
      if (table.isDestroyed()) return;
      if (table.isMaximized()) table.unmaximize();
      if (table.isMinimized()) table.restore();
      table.setMinimumSize(least.minWidth, least.minHeight);
      table.setBounds(cells[index]);
    };
    if (!table.isFullScreen()) return place();
    // Leaving full screen is animated; the window takes its new place only once that is over, and by
    // then the others are stacked, so it is put back in its place among them. With another app in
    // front the tables keep their order behind it: moveTop would lift them above that app's windows.
    table.once('leave-full-screen', () => {
      place();
      if (!BrowserWindow.getFocusedWindow()) return;
      const open = tableWindows();
      stack(frontNow(open), open);
    });
    table.setFullScreen(false);
  });
  stack(front);
  front.focus();
  return tables.length;
}

ipcMain.handle('win:arrange', (event, mode) => arrangeTables(mode === 'cascade' ? 'cascade' : 'tile', senderWindow(event)));
ipcMain.handle('table:turn', (event, acting) => {
  const target = senderWindow(event);
  if (!target) return;
  // Only a table can wait for the player; any window may say it no longer does.
  const waits = acting === true && tableWindows().includes(target);
  turns.set(target.id, waits);
  // A turn that timed out while the player was away must not leave the taskbar button flashing.
  if (!waits) stopAttention(target);
  bringForwardWaitingTable();
});
app.on('browser-window-created', (_event, window) => {
  const { id } = window;
  window.on('closed', () => turns.set(id, false));
});
// Coming back to the app from another one lands on the table that is waiting, not on a random window.
app.on('did-become-active', () => setImmediate(bringForwardWaitingTable));
// Only macOS says when the app is back. Elsewhere it is back when one of its windows takes the focus
// after none had it for a moment; a click from one of its windows to another is not a return.
if (process.platform !== 'darwin') {
  let away = false;
  app.on('browser-window-blur', () => setTimeout(() => { if (!BrowserWindow.getFocusedWindow()) away = true; }, AWAY_AFTER_MS));
  app.on('browser-window-focus', () => {
    if (!away) return;
    away = false;
    setImmediate(bringForwardWaitingTable);
  });
}

// Update: the built-in copy offers an update when openplayers.live runs a different build.
const shellUpdater = PLAYER_BUILD ? createShellUpdater({ autoUpdater, version: PLAYER_BUILD.version, feed: PLAYER_BUILD.updateFeed }) : null;
async function desktopUpdateStatus() {
  if (shellUpdater) return shellUpdater.status();
  if (DEV || REMOTE) return { outdated: false };
  const local = readLocalVersion(path.join(ROOT, 'dist', 'version.json'));
  const live = await fetchLiveVersion();
  return { outdated: isOutdated(local, live), local, live };
}
ipcMain.handle('update:status', desktopUpdateStatus);
ipcMain.handle('update:apply', async () => {
  if (shellUpdater) return shellUpdater.apply();
  if (!(await desktopUpdateStatus()).outdated) return false;
  writeMode(MODE_FILE, 'live');
  app.relaunch();
  app.quit();
  return true;
});
ipcMain.handle('win:isMaximized', (event) => senderWindow(event)?.isMaximized() ?? false);

ipcMain.handle('game:close', () => {
  if (gameWin && !gameWin.isDestroyed()) gameWin.close();
});

ipcMain.handle('game:open', (event, targetUrl, title) => {
  if (!isAllowedGamingoLaunchUrl(targetUrl)) {
    throw new Error('Invalid game launch URL');
  }
  if (gameWin && !gameWin.isDestroyed()) {
    gameWin.close();
  }
  const owner = senderWindow(event) || win;
  const bounds = owner && !owner.isDestroyed() ? owner.getBounds() : null;
  let currentGameWin;
  try {
    creatingGamingoWindow = true;
    currentGameWin = new BrowserWindow({
      parent: owner && !owner.isDestroyed() ? owner : undefined,
      width: bounds?.width || 1200,
      height: bounds?.height || 961,
      x: bounds?.x,
      y: bounds?.y,
      minWidth: 360,
      minHeight: 640,
      backgroundColor: '#100f15',
      autoHideMenuBar: true,
      title: typeof title === 'string' && title.trim() ? `${APP_NAME} — ${title.trim().slice(0, 80)}` : APP_NAME,
      webPreferences: {
        partition: 'gamingo',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    gameWin = currentGameWin;
  } finally {
    creatingGamingoWindow = false;
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    currentGameWin.on('closed', () => {
      const returnTo = gameReturnTargets.get(currentGameWin) || null;
      gameReturnTargets.delete(currentGameWin);
      if (gameWin === currentGameWin) gameWin = null;
      finish(resolve, returnTo ? { closed: true, returnTo } : { closed: true });
    });
    currentGameWin.webContents.on('did-fail-load', (_e, code, desc, validatedUrl, isMainFrame) => {
      if (isMainFrame && code !== -3) {
        console.error('Gamingo window load failed', code, desc, validatedUrl);
      }
    });
    currentGameWin.loadURL(targetUrl).catch((err) => {
      if (!currentGameWin.isDestroyed()) currentGameWin.close();
      finish(reject, err);
    });
  });
});

// The app only ever shows its own local server: block navigation anywhere else and deny
// every permission request (camera, microphone, notifications…).
app.on('web-contents-created', (_event, contents) => {
  if (creatingGamingoWindow) {
    contents.setWindowOpenHandler(({ url }) => {
      const returnTo = gamingoReturnTarget(url, URL);
      if (returnTo) {
        const win = BrowserWindow.fromWebContents(contents);
        if (win) gameReturnTargets.set(win, returnTo);
        setImmediate(() => win?.close());
      }
      return { action: 'deny' };
    });
    const guardGamingoNav = (event, target) => {
      const url = event?.url ?? target;
      const returnTo = gamingoReturnTarget(url, URL);
      if (returnTo) {
        event.preventDefault();
        const win = BrowserWindow.fromWebContents(contents);
        if (win) gameReturnTargets.set(win, returnTo);
        setImmediate(() => win?.close());
        return;
      }
      if (!isAllowedGamingoRuntimeUrl(url)) {
        event.preventDefault();
      }
    };
    contents.on('will-navigate', guardGamingoNav);
    contents.on('will-redirect', guardGamingoNav);
    contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    return;
  }

  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAppUrl(url, URL)) {
      return { action: 'allow', overrideBrowserWindowOptions: appWindowOptions(url, contents) };
    }
    if (!isGamingoDomain(url)) openExternalSafely(url);
    return { action: 'deny' };
  });

  if (REMOTE) {
    // The app windows have no native frame: without a page of its own, a failed load is a blank
    // window with no way to retry or close it.
    const showOffline = (failure) => {
      if (contents.isDestroyed() || !isUnavailable({ ...failure, appUrl: URL })) return;
      unavailablePages.set(contents, failure.url);
      contents.loadURL(offlinePageUrl()).catch(() => {});
    };
    contents.on('did-fail-load', (_e, errorCode, _desc, url, isMainFrame) => showOffline({ url, isMainFrame, errorCode }));
    contents.on('did-navigate', (_e, url, httpStatus) => showOffline({ url, httpStatus }));
  }

  guardRedirects(contents, URL);
  contents.on('will-navigate', (event, target, _isInPlace, isMainFrame) => {
    const mainFrame = (!event || event.isMainFrame !== false) && isMainFrame !== false;
    if (!mainFrame) {
      if (!isAllowedFrameUrl(target, URL)) event.preventDefault();
      return;
    }
    if (isAllowedAppUrl(target, URL)) return;
    event.preventDefault();
    if (!isGamingoDomain(target)) openExternalSafely(target);
  });
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
});

/** Opened from the disk image or Downloads, macOS may run the app read-only, where it cannot update. */
async function offerApplicationsFolder() {
  const asked = path.join(userData, 'applications-folder-asked');
  if (process.platform !== 'darwin' || app.isInApplicationsFolder() || fs.existsSync(asked)) return;
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    message: `Move ${APP_NAME} to your Applications folder?`,
    detail: 'The app can then keep itself up to date.',
    buttons: ['Move to Applications', 'Not now'],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) {
    app.moveToApplicationsFolder({
      conflictHandler: (conflict) => conflict === 'exists' && dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: `${APP_NAME} is already in your Applications folder. Replace it?`,
        detail: 'The copy that is there now moves to the Trash.',
        buttons: ['Replace', 'Keep the old one'],
        defaultId: 1,
        cancelId: 1,
      }) === 0,
    });
  }
  else fs.writeFileSync(asked, '');
}

app.whenReady().then(async () => {
  try {
    await startServer();
  } catch (e) {
    console.error('Failed to start local server', e);
    dialog.showErrorBox('OpenPlayers could not start', `The local server failed to start.\n\nData: ${app.getPath('userData')}\n\n${e && e.message ? e.message : e}`);
    app.quit();
    return;
  }
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' }, { role: 'forceReload' }, ...(PLAYER_BUILD ? [] : [{ role: 'toggleDevTools' }]), { type: 'separator' },
          { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' },
        ],
      },
      {
        role: 'window',
        submenu: [
          { role: 'minimize' }, { role: 'zoom' }, { type: 'separator' },
          { label: 'Tile Tables', accelerator: 'CmdOrCtrl+Alt+T', click: () => arrangeTables('tile', BrowserWindow.getFocusedWindow()) },
          { label: 'Cascade Tables', accelerator: 'CmdOrCtrl+Alt+C', click: () => arrangeTables('cascade', BrowserWindow.getFocusedWindow()) },
          { type: 'separator' }, { role: 'front' },
        ],
      },
    ]));
  }
  session.fromPartition('gamingo').setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  installCsp();
  createWindow();
  if (PLAYER_BUILD) {
    app.setAboutPanelOptions({
      applicationName: PLAYER_BUILD.name,
      applicationVersion: PLAYER_BUILD.version,
      version: PLAYER_BUILD.commit.slice(0, 8),
      copyright: 'Free software under the GNU AGPL v3.\nPlay Money has no cash value.',
      credits: `Source code: ${PLAYER_BUILD.sourceRepository}/tree/${PLAYER_BUILD.commit}`,
    });
    shellUpdater.start();
    offerApplicationsFolder().catch((error) => console.error('could not move the app', error));
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// SIGTERM lets the server cash every seated player out at their real stack before it exits.
let quittingWithServer = false;
app.on('before-quit', (event) => {
  if (quittingWithServer) {
    event.preventDefault();
    return;
  }
  if (!serverProc || serverProc.exitCode !== null || serverProc.killed) return;
  quittingWithServer = true;
  event.preventDefault();
  const proc = serverProc;
  serverProc = null;
  let finished = false;
  const finish = (code) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    app.exit(code === 0 ? 0 : 1);
  };
  const timer = setTimeout(() => {
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    finish(1);
  }, 3000);
  proc.once('exit', finish);
  try { proc.kill('SIGTERM'); } catch { finish(1); }
});
