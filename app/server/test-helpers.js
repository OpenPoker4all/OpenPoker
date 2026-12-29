// Shared helpers for integration tests: boot a real server on an ephemeral port with a throwaway database.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import WebSocket from 'ws';

const root = path.resolve(import.meta.dirname, '..');

// Throwaway data directories this process created. They are removed when the test
// process exits (not on stop()), so a test can restart a server on the same data.
const createdDataDirs = new Set();
// Servers this process started and that are still running, stopped first on a signal.
const liveServers = new Set();
const removeDataDirs = () => {
  for (const dir of createdDataDirs) fs.rmSync(dir, { recursive: true, force: true });
};
process.once('exit', removeDataDirs);
// A test killed by a timeout or Ctrl-C never reaches 'exit'. Stop its servers, remove its
// data directories, then die by the same signal so the caller sees how it ended.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => {
    for (const child of liveServers) child.kill('SIGKILL');
    removeDataDirs();
    process.kill(process.pid, signal);
  });
}

function newDataDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dangro-test-'));
  createdDataDirs.add(dir);
  return dir;
}

// A test file that imports server code may open db.js in its own process. Without a folder of its own it would
// share server/data with every other such file, and two of them seeding it at once fail. Import this file first.
process.env.GGPOKER_DATA ||= newDataDir();

// How long a fixture connection waits for the server's writers. Matches the server's own wait.
const FIXTURE_BUSY_TIMEOUT_MS = 5000;

/**
 * Open a running server's database for a script that reads and writes it between its own steps.
 * The server takes the write lock on its own timers (the organizer billing tick does every
 * second), and SQLite fails a second connection at once with "database is locked" unless
 * that connection sets a busy timeout. The caller closes the connection.
 * To only write rows, use writeFixture.
 */
export function openFixtureDb(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'ggpoker.db'));
  try { db.exec(`PRAGMA busy_timeout = ${FIXTURE_BUSY_TIMEOUT_MS}`); }
  catch (error) { db.close(); throw error; }
  return db;
}

/**
 * Write fixture rows straight into a running server's database, as one transaction, waiting
 * for the server's writers as openFixtureDb does. Returns whatever `write(db)` returns.
 */
export function writeFixture(dataDir, write) {
  const db = openFixtureDb(dataDir);
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = write(db);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } finally { db.close(); }
}

export function startServer({ dataDir = newDataDir(), env = {} } = {}) {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: '0', GGPOKER_DATA: dataDir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  liveServers.add(child);
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.once('exit', () => liveServers.delete(child));
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('server start timeout')); }, 15000);
    child.stdout.on('data', (d) => {
      out += String(d);
      const m = out.match(/LISTENING (\d+)/);
      if (m) { clearTimeout(timer); resolve(makeClient(child, Number(m[1]), dataDir, exited)); }
    });
    child.stderr.on('data', (d) => process.stderr.write(d));
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`exit ${code}`)); });
  });
}

function makeClient(child, port, dataDir, exited) {
  const base = `http://127.0.0.1:${port}`;
  const call = async (method, route, { token, body, headers = {} } = {}) => {
    const res = await fetch(base + route, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
  return {
    child, port, base, dataDir, exited,
    get: (route, opts) => call('GET', route, opts),
    /** Bring a tournament's scheduled start to now, so it may start (events never start early). */
    makeDue: (id) => {
      writeFixture(dataDir, (db) => {
        db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), id);
      });
    },
    post: (route, opts) => call('POST', route, opts),
    put: (route, opts) => call('PUT', route, opts),
    del: (route, opts) => call('DELETE', route, opts),
    login: async (login, password) => (await call('POST', '/api/auth/login', { body: { login, password } })).data.token,
    balance: async (token) => (await call('GET', '/api/me', { token })).data.user.balance,
    socket: (token, socketPort = port) => openSocket(socketPort, token),
    stop: async (signal = 'SIGKILL') => { child.kill(signal); await exited; },
  };
}

// A WebSocket wrapper that lets a test await the next message matching a predicate.
function openSocket(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${token}` } });
  const inbox = [];
  const waiters = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw));
    const i = waiters.findIndex((w) => w.accepts(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  const next = (match, timeoutMs = 5000) => {
    const i = inbox.findIndex(match);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for a socket message')), timeoutMs);
      waiters.push({ accepts: match, resolve: (m) => { clearTimeout(timer); resolve(m); } });
    });
  };
  return {
    ws,
    opened: new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); }),
    send: (msg) => ws.send(JSON.stringify(msg)),
    next,
    nextType: (type, timeoutMs) => next((m) => m.type === type, timeoutMs),
    // Resolves at once for a socket the server already closed (its close event has been and gone).
    close: () => new Promise((resolve) => {
      if (ws.readyState === WebSocket.CLOSED) return resolve();
      ws.once('close', resolve);
      ws.terminate();
    }),
  };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Seat humans at one table without bots in between: everyone watches, reserves seat i
 * (Take Seat; bots never take a reserved seat) and then buys in. A bot holding live cards
 * is never removed mid-hand, so this is how a test fills a table with humans only.
 * `players` are open sockets; resolves with each player's seat.
 */
export async function seatHumans(players, tableId, buyin) {
  for (const sock of players) {
    sock.send({ type: 'join_table', tableId, observe: true });
    await sock.next((m) => m.type === 'joined' && m.tableId === tableId);
  }
  for (const [seat, sock] of players.entries()) {
    sock.send({ type: 'reserve_seat', tableId, seat });
    await sock.next((m) => m.type === 'seat_reserved' && m.tableId === tableId);
  }
  const seats = [];
  for (const [seat, sock] of players.entries()) {
    sock.send({ type: 'join_table', tableId, buyin, seat });
    seats.push((await sock.next((m) => m.type === 'joined' && m.tableId === tableId && m.seat != null)).seat);
  }
  return seats;
}

// Read an SSE stream until a `data:` frame matches `match`.
export async function nextSseEvent(base, token, match, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const res = await fetch(`${base}/api/notifications/stream`, { headers: {authorization: `Bearer ${token}`}, signal: ctrl.signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error('SSE stream ended');
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        const line = frame.split('\n').find((l) => l.startsWith('data: '));
        const evt = line ? JSON.parse(line.slice(6)) : null;
        if (evt && match(evt)) return evt;
      }
    }
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}
