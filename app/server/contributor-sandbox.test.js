// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { sandboxEnvironment, startSandbox } from '../tools/contributor-sandbox.mjs';

test('sandbox environment excludes inherited payment credentials and production data/config', () => {
  const env = sandboxEnvironment('/tmp/fresh-sandbox-data', 'temporary-password');
  assert.equal(env.GGPOKER_DATA, '/tmp/fresh-sandbox-data');
  assert.equal(env.GGPOKER_BIND, '127.0.0.1');
  for (const key of ['GGPOKER_USAGE_BILLING', 'GGPOKER_ORGANIZER_CHIPS', 'GGPOKER_MARKETPLACE_ENFORCEMENT', 'GGPOKER_NERVIXPAY_MANUAL_FUNDING']) assert.equal(env[key], 'off');
  assert.equal(env.GGPOKER_TRUST_PROXY, undefined); assert.equal(env.NERVIXPAY_API_KEY, undefined);
});

test('sandbox starts the real browser/server app on loopback and removes only its temporary data on close', async () => {
  const sandbox = await startSandbox();
  try {
    assert.equal(new URL(sandbox.url).hostname, '127.0.0.1');
    const page = await fetch(sandbox.url); assert.equal(page.status, 200);
    assert.match(await page.text(), /src\/main.tsx/);
    const version = await fetch(sandbox.url + '/api/version?t=mobile-review');
    assert.equal(version.status, 200);
    assert.equal(version.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await version.json(), { version: 'dev', build: 'dev' });
    const billing = await (await fetch(sandbox.url + '/api/marketplace/billing')).json();
    assert.equal(billing.mode, 'off'); assert.equal(billing.manual_funding.enabled, false);
    const login = await fetch(sandbox.url + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: sandbox.url }, body: JSON.stringify({ login: 'admin', password: sandbox.password }) });
    assert.equal(login.status, 200); assert.ok((await login.json()).token);
    const otherOrigin = await fetch(sandbox.url + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://untrusted.invalid' }, body: '{}' });
    assert.equal(otherOrigin.status, 403);
  } finally { await sandbox.close(); }
  await assert.rejects(access(sandbox.directory));
});

test('sandbox reserves its browser port continuously before backend and Vite startup', async () => {
  let reservationObserved = false;
  const sandbox = await startSandbox({ onBrowserReserved: async ({ port }) => {
    const competitor = createNetServer();
    try {
      await assert.rejects(new Promise((resolve, reject) => {
        competitor.once('error', reject);
        competitor.listen(port, '127.0.0.1', resolve);
      }), (error) => error?.code === 'EADDRINUSE');
    } finally {
      if (competitor.listening) await new Promise(resolve => competitor.close(resolve));
    }
    reservationObserved = true;
  } });
  try {
    assert.equal(reservationObserved, true);
    assert.equal((await fetch(sandbox.url)).status, 200);
  } finally { await sandbox.close(); }
});

test('sandbox releases its reserved browser port if startup fails before the backend', async () => {
  let reservedPort;
  const failure = new Error('Intentional startup failure');
  await assert.rejects(startSandbox({ onBrowserReserved: ({ port }) => {
    reservedPort = port;
    throw failure;
  } }), error => error === failure);
  const replacement = createNetServer();
  try {
    await new Promise((resolve, reject) => {
      replacement.once('error', reject);
      replacement.listen(reservedPort, '127.0.0.1', resolve);
    });
  } finally {
    if (replacement.listening) await new Promise(resolve => replacement.close(resolve));
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) test(`sandbox command cleans up on terminal ${signal}`, { timeout: 40000 }, async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../tools/contributor-sandbox.mjs', import.meta.url))], { cwd: fileURLToPath(new URL('../', import.meta.url)), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  let output = '';
  child.stderr.on('data', chunk => { output += chunk; });
  let url;
  try {
    url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Sandbox timed out: ${output}`)), 25000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error(`Sandbox exited ${code}: ${output}`)); });
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/OpenPoker Play Money sandbox: (http:\/\/127\.0\.0\.1:\d+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    assert.equal((await fetch(url)).status, 200);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    const [code] = await closed;
    clearTimeout(timer);
    assert.equal(code, 0, output);
  }
  const api = output.match(/Local API: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
  const directory = output.match(/Temporary data: ([^\n]+)/)?.[1];
  assert.ok(api); assert.ok(directory);
  await assert.rejects(fetch(url));
  await assert.rejects(fetch(api));
  await assert.rejects(access(directory));
});

test('stopping a started sandbox kills its backend and removes its data before the signal handler returns', async () => {
  const stopping = new AbortController();
  const sandbox = await startSandbox({ signal: stopping.signal });
  try {
    const exited = once(sandbox.child, 'exit');
    stopping.abort();
    // Nothing is awaited between the abort and this check: a caller force-killed next loses nothing.
    assert.equal(existsSync(sandbox.directory), false);
    const [, signal] = await exited;
    assert.equal(signal, 'SIGKILL');
  } finally { await sandbox.close(); }
});

test('stopping a sandbox while it starts rejects and leaves no data behind', async () => {
  const ours = async () => (await readdir(tmpdir())).filter((name) => name.startsWith('openpoker-contributor-'));
  const before = new Set(await ours());
  const stopping = new AbortController();
  // The backend is starting 200 ms after the browser port is reserved.
  await assert.rejects(startSandbox({ signal: stopping.signal, onBrowserReserved: () => { setTimeout(() => stopping.abort(), 200); } }), { name: 'AbortError' });
  assert.deepEqual((await ours()).filter((name) => !before.has(name)), []);
});

test('a sandbox owner that crashes still stops the backend and removes its data', async () => {
  // Ctrl-C reaches Vite's esbuild child too, and its client can then throw in the owner before any
  // signal handler runs. The backend runs in its own process group, so only the owner can stop it.
  const sandboxModule = new URL('../tools/contributor-sandbox.mjs', import.meta.url).href;
  const owner = spawn(process.execPath, ['--input-type=module', '-e', `
    import { startSandbox } from ${JSON.stringify(sandboxModule)};
    const sandbox = await startSandbox();
    console.log('SANDBOX ' + JSON.stringify({ directory: sandbox.directory, pid: sandbox.child.pid }));
    setTimeout(() => { throw new TypeError('callback is not a function'); }, 50);
  `], { cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  owner.stdout.on('data', (chunk) => { output += chunk; });
  const [code] = await once(owner, 'exit');
  const { directory, pid } = JSON.parse(output.split('SANDBOX ')[1]);
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  try {
    assert.equal(code, 1, 'the owner crashed');
    assert.equal(existsSync(directory), false);
    for (let i = 0; i < 40 && alive(); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(alive(), false);
  } finally {
    if (alive()) process.kill(-pid, 'SIGKILL');
    rmSync(directory, { recursive: true, force: true });
  }
});
