// SPDX-License-Identifier: AGPL-3.0-only
// The server under test: always a throwaway local copy with its own empty database.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';

const APP = resolve(import.meta.dirname, '../..');
const START_TIMEOUT_MS = 30_000, STOP_TIMEOUT_MS = 20_000, HISTORY_TIMEOUT_MS = 120_000;
const HISTORY_SAMPLE = 20, HISTORY_CHUNK = 5000, HISTORY_HOURS = 24;
// An established site keeps about 17 ledger lines for every 10 hands.
const LEDGER_LINES_PER_HAND = 1.7;
// Nothing from the operator's shell reaches the server: no credentials, no live addresses.
const PASSED_ENV = ['PATH', 'TMPDIR', 'HOME'];
// As deploy/compose.yml runs it: the demo and rotation events compete with players for the same process.
const PRODUCTION_ENV = { NODE_ENV: 'production', GGPOKER_SHOWCASE_TOURNAMENTS: '1', DANGG_PLAY_ROTATION: '1', DANGG_PLAY_ROTATION_FORMATS: 'all' };

const EXPECTED_WARNING = /Operator TLS is not configured/;

const openDb = (dataDir) => new DatabaseSync(join(dataDir, 'ggpoker.db'), { timeout: 10_000 });

export async function startServer({ slow }) {
  const dataDir = mkdtempSync(join(tmpdir(), 'table-load-'));
  const env = Object.fromEntries(PASSED_ENV.filter((key) => process.env[key]).map((key) => [key, process.env[key]]));
  const child = spawn(process.execPath, ['--import', new URL('./probe.mjs', import.meta.url).href, 'server/index.js'], {
    cwd: APP, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...env, ...PRODUCTION_ENV, GGPOKER_ADMIN_PASSWORD: randomUUID(), PORT: '0', GGPOKER_DATA: dataDir, TABLE_LOAD_PROBE: '1' },
  });
  const probes = [], log = [];
  const exited = new Promise((done) => child.once('exit', (code, signal) => done({ code, signal })));
  const cleanUp = () => { child.kill('SIGKILL'); rmSync(dataDir, { recursive: true, force: true }); };
  process.once('exit', cleanUp);
  child.on('message', (message) => { if (message.kind === 'probe') probes.push(message); });
  child.stderr.on('data', (data) => { for (const line of String(data).split('\n')) if (line.trim() && !EXPECTED_WARNING.test(line)) log.push(line); });
  const port = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('The server did not start')), START_TIMEOUT_MS);
    let output = '';
    child.stdout.on('data', (data) => {
      output += data;
      const match = output.match(/LISTENING (\d+)/);
      if (match) { clearTimeout(timer); done(Number(match[1])); }
    });
    child.once('exit', (code) => { clearTimeout(timer); fail(new Error(`The server exited (${code})\n${log.join('\n')}`)); });
  });
  // macOS only: background priority runs the process on the efficiency cores, close to a small cloud CPU.
  const setSlow = (on) => { if (slow) execFileSync('taskpolicy', [on ? '-b' : '-B', '-p', String(child.pid)]); };
  setSlow(true);
  const speed = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('No speed measurement from the server')), START_TIMEOUT_MS);
    const read = (message) => { if (message.kind === 'speed') { clearTimeout(timer); child.off('message', read); done(message.opsPerSecond); } };
    child.on('message', read);
    child.send('speed');
  });
  return {
    base: `http://127.0.0.1:${port}`, dataDir, probes, log, speed, setSlow,
    async stop() {
      child.kill('SIGTERM');
      const result = await Promise.race([exited, wait(STOP_TIMEOUT_MS, null, { ref: false })]);
      if (!result) child.kill('SIGKILL');
      return !!result && result.code === 0;
    },
    remove: () => { process.off('exit', cleanUp); cleanUp(); },
  };
}

/** Copy the first hands the house bots play until the database is as large as an established one. */
export async function growHistory(dataDir, target) {
  const db = openDb(dataDir);
  try {
    const count = () => db.prepare('SELECT COUNT(*) n FROM hands').get().n;
    const deadline = Date.now() + HISTORY_TIMEOUT_MS;
    while (count() < HISTORY_SAMPLE) {
      if (Date.now() > deadline) throw new Error('The house bots played too few hands to copy');
      await wait(500);
    }
    const columns = db.prepare('PRAGMA table_info(hands)').all().map((c) => c.name).filter((c) => !['id', 'hand_id', 'created_at'].includes(c)).join(',');
    const last = db.prepare('SELECT MAX(id) id FROM hands').get().id;
    const copy = db.prepare(`INSERT INTO hands (hand_id,created_at,${columns})
      SELECT lower(hex(randomblob(16))), datetime('now','-'||(abs(random())%?)||' minutes'), ${columns}
      FROM hands h, (WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?) SELECT i FROM n) WHERE h.id<=? LIMIT ?`);
    for (let left = target - count(); left > 0; left -= HISTORY_CHUNK) {
      copy.run(HISTORY_HOURS * 60, HISTORY_CHUNK, last, Math.min(left, HISTORY_CHUNK));
      await wait(20);
    }
    const ledger = db.prepare(`INSERT INTO transactions (user_id,kind,currency,amount,balance_after,memo,created_at)
      SELECT 0,'tourney_buyin','PLAY',0,0,'Load test history',created_at FROM hands ORDER BY id LIMIT ?`);
    for (let left = Math.round(target * LEDGER_LINES_PER_HAND); left > 0;) {
      left -= Number(ledger.run(Math.min(left, HISTORY_CHUNK)).changes);
      await wait(20);
    }
    return count();
  } finally { db.close(); }
}

/** Chips handed out less the chips in the saved seats. Null once the event has finished: its seats are gone. */
function missingTournamentChips(db, id) {
  const event = db.prepare('SELECT status,entrants,starting_stack FROM tournaments WHERE id=?').get(id);
  if (event.status !== 'running') return null;
  const { state } = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(id);
  const inPlay = JSON.parse(state).flights.flatMap((f) => f.players || []).reduce((n, p) => n + p.stack, 0);
  return event.entrants * event.starting_stack - inPlay;
}

/** After a clean stop: does every chip add up? */
export function auditMoney(dataDir, userIds, { tableIds, tournamentId }) {
  const db = openDb(dataDir);
  try {
    const ids = JSON.stringify(userIds);
    const { balances, ledger } = db.prepare(`SELECT
      (SELECT SUM(balance) FROM users WHERE id IN (SELECT value FROM json_each(?1))) balances,
      (SELECT SUM(amount) FROM transactions WHERE currency='USD' AND user_id IN (SELECT value FROM json_each(?1))) ledger`).get(ids);
    const mismatched = db.prepare(`SELECT COUNT(*) n FROM users u WHERE id IN (SELECT value FROM json_each(?))
      AND (balance<0 OR balance<>(SELECT COALESCE(SUM(amount),0) FROM transactions WHERE user_id=u.id AND currency='USD'))`).get(ids).n;
    const welcome = db.prepare(`SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE kind='welcome' AND user_id IN (SELECT value FROM json_each(?))`).get(ids).n;
    const hands = tableIds.length
      ? db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(json_extract(result,'$.rake')),0) rake FROM hands WHERE table_id IN (SELECT value FROM json_each(?))`).get(JSON.stringify(tableIds))
      : db.prepare('SELECT COUNT(*) n, 0 rake FROM hands WHERE tournament_id=?').get(tournamentId);
    const missingChips = tournamentId ? missingTournamentChips(db, tournamentId) : welcome - balances - hands.rake;
    return { balances, ledger, welcome, mismatchedWallets: mismatched, hands: hands.n, rake: hands.rake, missingChips };
  } finally { db.close(); }
}
