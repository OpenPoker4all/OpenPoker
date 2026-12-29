#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Runs the contributor's local source, not uploaded third-party code on a shared host.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer as createHttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const app = fileURLToPath(new URL('../', import.meta.url));
export function sandboxEnvironment(dataDir, password) {
  return {
    PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), NODE_ENV: 'development',
    PORT: '0', GGPOKER_BIND: '127.0.0.1', GGPOKER_DATA: dataDir, GGPOKER_DEV: '1',
    GGPOKER_SEED_DEMO: '1', GGPOKER_ADMIN_PASSWORD: password, GGPOKER_ADMIN_ALLOW: '127.0.0.1/32',
    GGPOKER_MARKETPLACE_ENFORCEMENT: 'off', GGPOKER_USAGE_BILLING: 'off', GGPOKER_ORGANIZER_CHIPS: 'off',
    GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'off',
  };
}

/**
 * For an owner with no signal handlers of its own: Ctrl-C or a CI stop would otherwise end Node
 * without running exit listeners, and the backend in its own process group would keep running.
 */
export function stopOnSignals() {
  const stopping = new AbortController();
  for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
    process.once(name, () => { stopping.abort(); process.exit(code); });
  }
  return stopping.signal;
}

/**
 * `signal` stops the sandbox at once, during or after startup: the backend runs in its own
 * process group, so a caller that is then force-killed (CI's grace period, Puppeteer's exit on
 * Ctrl-C) cannot rely on close() finishing. The caller still calls close() for the rest.
 * `env` adds server settings for one caller, such as the bot-filled daily events.
 */
export async function startSandbox({ onBrowserReserved, signal, env = {} } = {}) {
  signal?.throwIfAborted();
  // Created synchronously: a Ctrl-C during startup must find both the folder and its cleanup.
  const directory = mkdtempSync(path.join(tmpdir(), 'openpoker-contributor-'));
  const password = randomBytes(18).toString('base64url');
  let child, web, browser, closing;
  // Synchronous, so it completes inside the caller's signal handler. Once the backend has exited,
  // its process-group ID can be reused by another process, so only a running backend is signalled.
  const stopNow = () => {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the backend has already exited */ }
    }
    // A failed removal must not stop the exit listeners of other sandboxes in this process.
    try { rmSync(directory, { recursive: true, force: true }); }
    catch (error) { console.warn(`Could not remove the sandbox data in ${directory}: ${error.message}`); }
  };
  signal?.addEventListener('abort', stopNow, { once: true });
  if (signal?.aborted) stopNow();
  // Also when the owner exits before close() is done: a crash or a process.exit() from a signal
  // handler (Puppeteer's on Ctrl-C) still runs exit listeners.
  process.on('exit', stopNow);
  // Each step runs once. If one fails, a later close() retries what is left; the stop and exit
  // listeners stay until the data is gone, because they are its last cleanup.
  const closeOnce = async () => {
    if (web) { await web.close(); web = undefined; }
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
        child.kill('SIGTERM');
      });
    }
    if (browser) {
      const server = browser;
      browser = undefined;
      await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    }
    await rm(directory, { recursive: true, force: true });
    signal?.removeEventListener('abort', stopNow);
    process.off('exit', stopNow);
  };
  // The reset runs in a later microtask, after `closing` holds this attempt.
  const close = () => closing ||= closeOnce().catch((error) => { closing = undefined; throw error; });
  try {
    // Hold the browser origin continuously: probing then reopening the port lets the backend
    // or another local process claim it between allocation and Vite startup.
    browser = createHttpServer((req, res) => {
      // Vite serves live source; retained production dist metadata must not trigger reloads.
      if (req.method === 'GET' && req.url?.split('?')[0] === '/api/version') {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ version: 'dev', build: 'dev' }));
        return;
      }
      if (web) web.middlewares(req, res);
      else { res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end('Sandbox starting'); }
    });
    await new Promise((resolve, reject) => { browser.once('error', reject); browser.listen(0, '127.0.0.1', resolve); });
    const webPort = browser.address().port;
    const url = `http://127.0.0.1:${webPort}`;
    await onBrowserReserved?.({ port: webPort, url });
    signal?.throwIfAborted();
    child = spawn(process.execPath, ['server/index.js'], { cwd: app, env: { ...sandboxEnvironment(path.join(directory, 'data'), password), GGPOKER_PUBLIC_ORIGIN: url, ...env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const port = await new Promise((resolve, reject) => {
      let output = '';
      // The wait's own abort listener goes once it settles; stopNow stays attached until close().
      const onAbort = () => settle(reject, signal.reason);
      const timer = setTimeout(() => settle(reject, new Error('Sandbox startup timed out.')), 20000);
      function settle(finish, value) { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); finish(value); }
      child.once('error', (error) => settle(reject, error));
      child.once('exit', (code) => settle(reject, new Error(`Sandbox server exited (${code}).`)));
      signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout.on('data', (chunk) => {
        output = (output + chunk).slice(-4000);
        const match = output.match(/LISTENING (\d+)/);
        if (match) settle(resolve, Number(match[1]));
      });
      child.stderr.on('data', (chunk) => process.stderr.write(chunk));
    });
    const api = `http://127.0.0.1:${port}`;
    // Own HTTP and signals: Vite's standalone SIGTERM handler exits before our cleanup.
    web = await createServer({ root: app, configFile: path.join(app, 'vite.config.ts'), envDir: directory, cacheDir: path.join(directory, 'vite'),
      optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
      server: { middlewareMode: { server: browser }, hmr: { server: browser }, host: '127.0.0.1', port: webPort, strictPort: true, open: false, proxy: { '/api': { target: api, changeOrigin: true }, '/ws': { target: api.replace('http:', 'ws:'), ws: true, changeOrigin: true } } } });
    signal?.throwIfAborted();
    return { url, api, directory, password, close, child };
  } catch (error) { await close(); throw error; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 2) throw new Error('No external URL, data directory or arguments are accepted.');
  const started = startSandbox();
  let stopping = false;
  const stop = code => {
    if (stopping) return;
    stopping = true;
    void started.then(sandbox => sandbox.close()).then(() => process.exit(code), error => { console.error(error.message); process.exit(1); });
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0));
  const sandbox = await started;
  console.log(`\nOpenPoker Play Money sandbox: ${sandbox.url}\nLocal API: ${sandbox.api}\nTemporary data: ${sandbox.directory}\nTemporary local admin: admin / ${sandbox.password}\nNo payments or real Cash Chips. Stop with Ctrl+C; this sandbox database is then removed.\nBrowser changes hot-reload. Restart the sandbox after changing server code.\n`);
  sandbox.child.once('exit', () => stop(1));
}
