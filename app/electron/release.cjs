// The downloadable player app: a small signed shell that opens its operator's site and updates itself.
// desktop/build.mjs marks it in its package.json. Without the mark this is a developer copy, which
// runs its own server.
const fs = require('node:fs');
const path = require('node:path');
const { isAllowedAppUrl } = require('./origin.cjs');

const UPDATE_CHECK_MS = 4 * 60 * 60 * 1000;

/** What desktop/build.mjs wrote into a player build, or null for every other copy. */
function readPlayerBuild(packageFile) {
  let data;
  try {
    data = require(packageFile);
  } catch {
    return null;
  }
  const release = data.desktopRelease;
  if (!release) return null;
  for (const address of [release.serverUrl, release.updateFeed]) {
    if (!String(address).startsWith('https://')) throw new Error('A player build needs https addresses');
  }
  return {
    name: String(data.productName), version: String(data.version), commit: String(release.commit),
    serverUrl: release.serverUrl, updateFeed: release.updateFeed, sourceRepository: release.sourceRepository,
  };
}

/**
 * Downloads a newer signed app in the background. It is installed when the player presses Update,
 * or by itself the next time the app starts, so it never interrupts a hand.
 */
function createShellUpdater({ autoUpdater, version, feed, log = console.error }) {
  let checking = false;
  let ready = null;
  const check = () => {
    // Every check downloads the update again, so one at a time and none once it is here.
    if (checking || ready) return;
    checking = true;
    try {
      autoUpdater.checkForUpdates();
    } catch (error) {
      checking = false;
      log('update check failed', error);
    }
  };
  return {
    start() {
      autoUpdater.on('error', (error) => { checking = false; log('update failed', error); });
      autoUpdater.on('update-not-available', () => { checking = false; });
      autoUpdater.on('update-downloaded', (_event, _notes, name) => {
        checking = false;
        ready = { version: String(name || 'new'), build: 'app' };
      });
      try {
        autoUpdater.setFeedURL({ url: feed, serverType: 'json' });
      } catch (error) {
        // An unsigned build cannot update itself; it still plays.
        log('updates are off', error);
        return;
      }
      check();
      setInterval(check, UPDATE_CHECK_MS).unref?.();
    },
    status: () => (ready
      ? { outdated: true, app: true, local: { version, build: 'app' }, live: ready }
      : { outdated: false }),
    apply() {
      if (!ready) return false;
      autoUpdater.quitAndInstall();
      return true;
    },
  };
}

/** True when an app page could not be shown: no connection, or the server is restarting. */
function isUnavailable({ url, appUrl, isMainFrame = true, errorCode = 0, httpStatus = 0 }) {
  if (!isMainFrame || !isAllowedAppUrl(url, appUrl)) return false;
  // -3 is a load the app itself replaced or cancelled.
  // The proxy answers 404 or 502 while the site is being replaced.
  return (errorCode !== 0 && errorCode !== -3) || httpStatus === 404 || httpStatus >= 500;
}

/** The retry page as an address of its own: a player build gives file: pages no access to the app archive. */
function offlinePageUrl() {
  return `data:text/html;charset=utf-8;base64,${fs.readFileSync(path.join(__dirname, 'offline.html')).toString('base64')}`;
}

module.exports = { offlinePageUrl, UPDATE_CHECK_MS, readPlayerBuild, createShellUpdater, isUnavailable };
