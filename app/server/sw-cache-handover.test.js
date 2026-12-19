// SPDX-License-Identifier: AGPL-3.0-only
/* The service worker replaces the previous build's cache with its own. These tests run the real
   public/sw.js against an in-memory Cache Storage to check an update never leaves an installed
   app without a page to open offline. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'sw.js'), 'utf8');
const ORIGIN = 'https://golden-aces.openplayers.live';
const OLD_CACHE = 'dangro-20260101000000';
const NEW_CACHE = 'dangro-20260202000000';

const page = (body) => ({ ok: true, body, headers: { get: () => 'text/html; charset=utf-8' }, clone() { return this; } });
const failure = () => ({ ok: false, body: 'error', headers: { get: () => 'application/json' }, clone() { return this; } });
const pathOf = (request) => new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname;

/** A Cache Storage that behaves like the browser's: addAll stores nothing unless every response is ok. */
function cacheStorage(fetchPath) {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return {
      match: async (request) => entries.get(pathOf(request)),
      put: async (request, response) => { entries.set(pathOf(request), response); },
      addAll: async (urls) => {
        const responses = await Promise.all(urls.map((url) => fetchPath(pathOf(url))));
        if (responses.some((response) => !response.ok)) throw new TypeError('addAll: a request failed');
        urls.forEach((url, i) => entries.set(pathOf(url), responses[i]));
      },
    };
  };
  return {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    match: async (request) => {
      for (const entries of stores.values()) if (entries.has(pathOf(request))) return entries.get(pathOf(request));
      return undefined;
    },
  };
}

/** Load sw.js as build `NEW_CACHE` over the caches a previous build left behind. */
async function updatedWorker({ serverHealthy }) {
  const server = { healthy: serverHealthy, online: true };
  const fetchPath = async (pathname) => {
    if (!server.online) throw new TypeError('offline');
    return server.healthy ? page(`new build ${pathname}`) : failure();
  };
  const caches = cacheStorage(fetchPath);
  const previous = await caches.open(OLD_CACHE);
  await previous.put('/', page('previous build shell'));
  await previous.put('/assets/app-old.js', page('previous build script'));

  const listeners = new Map();
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, listener) => listeners.set(type, listener),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  };
  vm.runInNewContext(SOURCE.replace('__BUILD__', NEW_CACHE.replace('dangro-', '')), {
    self, caches, URL, Response: { error: () => ({ ok: false, body: 'network error' }) },
    fetch: (request) => fetchPath(pathOf(request)),
  });
  const lifecycle = async (type) => {
    let done;
    listeners.get(type)({ waitUntil: (promise) => { done = promise; } });
    await done;
  };
  await lifecycle('install');
  await lifecycle('activate');
  const navigate = async () => {
    let answer;
    listeners.get('fetch')({
      request: { method: 'GET', mode: 'navigate', url: `${ORIGIN}/`, destination: 'document' },
      respondWith: (promise) => { answer = promise; },
    });
    const response = await answer;
    await new Promise((resolve) => setImmediate(resolve));
    return response;
  };
  return { caches, server, navigate };
}

test('an update that cannot fetch its page keeps the previous build for offline launches', async () => {
  const { caches, server, navigate } = await updatedWorker({ serverHealthy: false });

  assert.deepEqual(await caches.keys(), [OLD_CACHE, NEW_CACHE], 'the previous build is kept while this one has no shell');
  server.online = false;
  assert.equal((await navigate()).body, 'previous build shell', 'an offline launch still opens');
  assert.equal((await caches.match('/assets/app-old.js')).body, 'previous build script', 'with the script that page needs');

  // The server recovers: the next page that loads becomes this build's shell, also offline.
  server.online = true;
  server.healthy = true;
  assert.equal((await navigate()).body, 'new build /');
  server.online = false;
  assert.equal((await navigate()).body, 'new build /', 'this build’s shell wins over the previous one');
});

test('a healthy update drops the previous build and keeps its own shell', async () => {
  const { caches, server, navigate } = await updatedWorker({ serverHealthy: true });

  assert.deepEqual(await caches.keys(), [NEW_CACHE], 'old bundles do not pile up');
  server.online = false;
  assert.equal((await navigate()).body, 'new build /');
});
