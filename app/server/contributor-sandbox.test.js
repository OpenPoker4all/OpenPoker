// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { access, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { getEventListeners, once } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import path from 'node:path';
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
  // setImmediate runs after the backend is spawned and before it can report it is listening, so the
  // abort always lands while the backend starts.
  await assert.rejects(startSandbox({ signal: stopping.signal, onBrowserReserved: () => { setImmediate(() => stopping.abort()); } }), { name: 'AbortError' });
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

// Starts an owner process with `body` after the sandbox module is imported, and returns its exit and
// the JSON it printed after "SANDBOX ".
async function runOwner(body, { imports = 'startSandbox', onReady } = {}) {
  const sandboxModule = new URL('../tools/contributor-sandbox.mjs', import.meta.url).href;
  const owner = spawn(process.execPath, ['--input-type=module', '-e', `
    import { ${imports} } from ${JSON.stringify(sandboxModule)};
    ${body}
  `], { cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  owner.stdout.on('data', (chunk) => {
    output += chunk;
    if (onReady && output.includes('SANDBOX ')) { const ready = onReady; onReady = null; ready(owner); }
  });
  const [code, signal] = await once(owner, 'exit');
  const printed = output.split('SANDBOX ')[1];
  return { code, signal, printed: printed ? JSON.parse(printed) : null };
}

const processAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function waitForExit(pid) {
  for (let i = 0; i < 40 && processAlive(pid); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  return !processAlive(pid);
}

test('a sandbox whose backend has exited never signals that process group again', async () => {
  // Once the backend is gone its process-group ID can be reused by an unrelated process.
  const stopping = new AbortController();
  const sandbox = await startSandbox({ signal: stopping.signal });
  const kill = process.kill;
  const signalled = [];
  try {
    const exited = once(sandbox.child, 'exit');
    process.kill(-sandbox.child.pid, 'SIGKILL');
    await exited;
    process.kill = (pid, signal) => { signalled.push(pid); return kill.call(process, pid, signal); };
    stopping.abort();
    assert.deepEqual(signalled, []);
    assert.equal(existsSync(sandbox.directory), false);
  } finally { process.kill = kill; await sandbox.close(); }
});

test('a closed sandbox leaves no listener on a reused stop signal or on process exit', async () => {
  const stopping = new AbortController();
  const exitListeners = process.listenerCount('exit');
  const sandbox = await startSandbox({ signal: stopping.signal });
  try {
    // The startup wait has settled: only the stop itself stays attached while the sandbox runs.
    assert.equal(getEventListeners(stopping.signal, 'abort').length, 1);
  } finally { await sandbox.close(); }
  assert.equal(getEventListeners(stopping.signal, 'abort').length, 0);
  assert.equal(process.listenerCount('exit'), exitListeners);
});

test('a close() whose removal failed can be retried, and keeps the exit cleanup until the data is gone', { skip: process.getuid?.() === 0 && 'root can remove an unreadable folder, so removal cannot fail' }, async () => {
  const exitListeners = process.listenerCount('exit');
  const sandbox = await startSandbox();
  const locked = path.join(sandbox.directory, 'locked');
  try {
    mkdirSync(locked);
    writeFileSync(path.join(locked, 'file'), '');
    chmodSync(locked, 0);
    await assert.rejects(sandbox.close(), /EACCES|EPERM/);
    assert.ok(existsSync(sandbox.directory));
    assert.equal(process.listenerCount('exit'), exitListeners + 1, 'the data still needs its exit cleanup');
    chmodSync(locked, 0o700);
    await sandbox.close();
    assert.equal(existsSync(sandbox.directory), false, 'the retry removed the data');
    assert.equal(process.listenerCount('exit'), exitListeners);
  } finally {
    if (existsSync(locked)) chmodSync(locked, 0o700);
    await sandbox.close().catch(() => {});
    rmSync(sandbox.directory, { recursive: true, force: true });
  }
});

test('a sandbox can be cleaned up on exit from the moment it has data', async () => {
  // A Ctrl-C during startup ends the owner before any await resumes, so the data folder and its exit
  // cleanup must both exist before startSandbox() first waits.
  const ours = () => readdirSync(tmpdir()).filter((name) => name.startsWith('openpoker-contributor-'));
  const before = new Set(ours());
  const exitListeners = process.listenerCount('exit');
  const starting = startSandbox();
  try {
    // Checked without awaiting anything, as a signal handler would see it.
    const created = ours().filter((name) => !before.has(name));
    assert.equal(created.length, 1, 'the data folder exists when startSandbox() returns its promise');
    assert.equal(process.listenerCount('exit'), exitListeners + 1);
  } finally { await (await starting).close(); }
});

test("one sandbox's failed removal does not stop another sandbox's exit cleanup", { skip: process.getuid?.() === 0 && 'root can remove an unreadable folder, so removal cannot fail' }, async () => {
  const { printed } = await runOwner(`
    import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
    const first = await startSandbox();
    const second = await startSandbox();
    // A folder the owner cannot read makes removing the first sandbox's data fail.
    const locked = first.directory + '/locked';
    mkdirSync(locked); writeFileSync(locked + '/file', ''); chmodSync(locked, 0);
    console.log('SANDBOX ' + JSON.stringify({ first: first.directory, locked, second: second.directory, pid: second.child.pid, firstPid: first.child.pid }));
    process.exit(0);
  `);
  assert.ok(printed, 'the owner started both sandboxes');
  try {
    assert.equal(existsSync(printed.second), false);
    assert.equal(await waitForExit(printed.pid), true);
    assert.equal(await waitForExit(printed.firstPid), true);
  } finally {
    if (existsSync(printed.locked)) chmodSync(printed.locked, 0o700);
    for (const pid of [printed.pid, printed.firstPid]) if (processAlive(pid)) process.kill(-pid, 'SIGKILL');
    for (const directory of [printed.first, printed.second]) rmSync(directory, { recursive: true, force: true });
  }
});

test('an owner with no signal handlers of its own still stops its sandbox when CI stops it', async () => {
  // Without a handler, SIGTERM ends Node without running exit listeners.
  const { code, printed } = await runOwner(`
    const sandbox = await startSandbox({ signal: stopOnSignals() });
    console.log('SANDBOX ' + JSON.stringify({ directory: sandbox.directory, pid: sandbox.child.pid }));
    setInterval(() => {}, 1000);
  `, { imports: 'startSandbox, stopOnSignals', onReady: (owner) => owner.kill('SIGTERM') });
  assert.ok(printed, 'the owner started its sandbox');
  try {
    assert.equal(code, 143);
    assert.equal(existsSync(printed.directory), false);
    assert.equal(await waitForExit(printed.pid), true);
  } finally {
    if (processAlive(printed.pid)) process.kill(-printed.pid, 'SIGKILL');
    rmSync(printed.directory, { recursive: true, force: true });
  }
});
