/* OpenPlayers service worker — makes the phone client installable and keeps the
   shell usable on a flaky connection. Navigation is network-first so a new
   deployment is picked up on the next launch; hashed build assets are
   cache-first because their URL changes with every build. */
// Replaced at build time with the app build stamp (YYYYMMDDHHmmss).
const VERSION = 'dangro-__BUILD__';
const SHELL = '/';

/** Drop every cache but this build's and a later build's, whose worker may be installing right now.
    That includes hashed assets from earlier builds, so a long-lived installed app does not
    accumulate old bundles forever. Build stamps sort by time. */
const dropEarlierCaches = async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter((key) => !key.startsWith('dangro-') || key < VERSION).map((key) => caches.delete(key)));
};

/** The page an offline launch opens: this build's shell, else the most recent other build still kept. */
const offlineShell = async () => {
  const others = (await caches.keys()).filter((key) => key !== VERSION).sort().reverse();
  for (const key of [VERSION, ...others]) {
    const hit = await (await caches.open(key)).match(SHELL);
    if (hit) return hit;
  }
  return undefined;
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll([SHELL, '/manifest.webmanifest']))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    // Fetch the shell again: install may have failed to, or stored it from a release the server no longer
    // runs (a rollback in between). addAll stores nothing when a request fails, so an install-time shell stays.
    await cache.addAll([SHELL, '/manifest.webmanifest']).catch(() => undefined);
    // Earlier builds go only once this build has a shell of its own: until then the previous build is
    // what an offline launch opens, and the first page that loads finishes the cleanup.
    if (await cache.match(SHELL)) await dropEarlierCaches();
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws')) return;
  // Licence and notices are plain files, not the app: leave them to the browser.
  if (url.pathname.startsWith('/legal/') || /^\/openpoker(?:\/|\.html)?$/.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Only a real app page may become the offline shell, never a file or an error page.
          if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) {
            const copy = response.clone();
            // waitUntil keeps the worker alive until the shell is stored and earlier builds are dropped.
            event.waitUntil(caches.open(VERSION).then((cache) => cache.put(SHELL, copy)).then(dropEarlierCaches).catch(() => undefined));
          }
          return response;
        })
        .catch(() => offlineShell().then((hit) => hit || Response.error()))
    );
    return;
  }

  const cacheable = /\/assets\//.test(url.pathname)
    && ['script', 'style', 'font', 'image'].includes(request.destination);
  if (!cacheable) return;

  event.respondWith(
    caches.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      });
    })
  );
});
