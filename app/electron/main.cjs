const { app, BrowserWindow, ipcMain, Menu, shell, dialog, session } = require('electron');
const path = require('node:path');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { URL: NodeURL } = require('node:url');
const { LIVE_URL, readLocalVersion, isOutdated, readMode, writeMode, fetchLiveVersion } = require('./update.cjs');
const { profilePath } = require('./profile.cjs');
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
const gameReturnTargets = new WeakMap();


const ROOT = path.join(__dirname, '..');
app.setName('OpenPlayers');
// GGPOKER_USER_DATA points a test or second instance at its own profile and database.
const userData = profilePath(app.getPath('appData'), process.env.GGPOKER_USER_DATA);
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

const DEV = process.env.GGPOKER_DEV === '1';
// Once the player presses Update, the app plays on openplayers.live instead of its built-in copy.
const MODE_FILE = path.join(app.getPath('userData'), 'desktop.json');
const ON_LIVE = !DEV && !process.env.GGPOKER_SERVER_URL && readMode(MODE_FILE) === 'live';
const REMOTE_SERVER = String(process.env.GGPOKER_SERVER_URL || (ON_LIVE ? LIVE_URL : '')).replace(/\/$/, '');
const REMOTE = !DEV && !!REMOTE_SERVER;
if (REMOTE && !/^https?:\/\//.test(REMOTE_SERVER)) {
  throw new Error('GGPOKER_SERVER_URL must start with https:// (or http:// for local testing)');
}
const PORT = Number(process.env.GGPOKER_PORT || 5198);
let URL = REMOTE ? REMOTE_SERVER : (DEV ? 'http://localhost:5199' : `http://127.0.0.1:${PORT}`);

if (DEV || process.env.GGPOKER_CDP === '1') {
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
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: applyAppCspHeaders(details.responseHeaders, details.url, URL, csp) });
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
  win = new BrowserWindow({
    width: 1200,
    height: 961,
    minWidth: 360,
    minHeight: 640,
    frame: false,
    transparent: false,
    backgroundColor: '#0a0a0b',
    hasShadow: true,
    resizable: true,
    show: true,
    center: true,
    title: 'OpenPlayers',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadURL(URL);
  win.setPosition(80, 60);
  win.show();
  win.setAlwaysOnTop(true);
  win.focus();
  app.focus({ steal: true });
  setTimeout(() => { win?.setAlwaysOnTop(false); }, 1500);
  win.webContents.on('did-fail-load', (e, code, desc) => console.error('load failed', code, desc));
  win.webContents.on('render-process-gone', (e, d) => console.error('renderer gone', d));
 if (process.env.GGPOKER_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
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
ipcMain.handle('win:minimize', (event) => { senderWindow(event)?.minimize(); });
ipcMain.handle('win:maximize', (event) => {
  const target = senderWindow(event);
  if (!target) return;
  if (target.isMaximized()) target.unmaximize();
  else target.maximize();
});
// Update: the built-in copy offers an update when openplayers.live runs a different build.
async function desktopUpdateStatus() {
  if (DEV || REMOTE) return { outdated: false };
  const local = readLocalVersion(path.join(ROOT, 'dist', 'version.json'));
  const live = await fetchLiveVersion();
  return { outdated: isOutdated(local, live), local, live };
}
ipcMain.handle('update:status', desktopUpdateStatus);
ipcMain.handle('update:apply', async () => {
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
      title: typeof title === 'string' && title.trim() ? `OpenPlayers — ${title.trim().slice(0, 80)}` : 'OpenPlayers',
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
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1200, height: 961, minWidth: 360, minHeight: 640,
          frame: false, transparent: false, backgroundColor: '#0a0a0b',
          hasShadow: true, title: 'OpenPlayers',
          webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
        },
      };
    }
    if (!isGamingoDomain(url)) openExternalSafely(url);
    return { action: 'deny' };
  });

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
          { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' },
          { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' },
        ],
      },
      { role: 'windowMenu' },
    ]));
  }
  session.fromPartition('gamingo').setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  installCsp();
  createWindow();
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
