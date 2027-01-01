// SuperAdmin "Stuck flows" (2026-12-06): Cash Chip and Spin states that hold chips and that
// nothing resolves while the server runs. The query module is read-only; these tests seed the
// columns it reads and check what is and is not reported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { listStuckFlows, STALE_PLAY_MONEY_AFTER_MS, STUCK_AFTER_MS } from './admin-stuck-flows.js';

const NOW = Date.parse('2026-12-06T16:00:00Z');
const old = new Date(NOW - STUCK_AFTER_MS - 60_000).toISOString();
const fresh = new Date(NOW - 60_000).toISOString();

function seededDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE organizer_chip_spin_rounds (id TEXT, table_id TEXT, state TEXT, entry_total INTEGER, created_at TEXT, committed_at TEXT);
    CREATE TABLE tournaments (id TEXT, name TEXT, owner_id INTEGER, entrants INTEGER, start_at TEXT, status TEXT, chip_economy INTEGER, run_id TEXT NOT NULL DEFAULT 'run-shown');
    CREATE TABLE organizer_chip_sessions (session_id TEXT, organizer_id INTEGER, user_id INTEGER, table_id TEXT, held INTEGER, status TEXT, opened_at TEXT);
    CREATE TABLE organizer_chip_buybacks (id TEXT, organizer_id INTEGER, requester_id INTEGER, chips INTEGER, state TEXT, processing_at TEXT, updated_at TEXT);
    CREATE TABLE organizer_session_credits (id TEXT, organizer_id INTEGER, user_id INTEGER, amount INTEGER, state TEXT, updated_at TEXT);
    CREATE TABLE organizer_funding_requests (id TEXT, organizer_id INTEGER, user_id INTEGER, amount INTEGER, state TEXT, checkout_started INTEGER, updated_at TEXT);
  `);
  const ins = (sql, ...rows) => { const st = db.prepare(sql); for (const r of rows) st.run(...r); };
  ins('INSERT INTO organizer_chip_spin_rounds VALUES (?,?,?,?,?,?)',
    ['r-disputed', 't1', 'disputed', 300, fresh, fresh], ['r-committed-old', 't2', 'committed', 300, old, old],
    ['r-committed-new', 't3', 'committed', 300, fresh, fresh], ['r-complete', 't4', 'complete', 300, old, old]);
  ins('INSERT INTO tournaments (id,name,owner_id,entrants,start_at,status,chip_economy) VALUES (?,?,?,?,?,?,?)',
    ['e-paused', 'Paused', 2, 4, old, 'paused', 1], ['e-late', 'Late', 2, 1, old, 'registering', 1],
    ['e-future', 'Future', 2, 1, new Date(NOW + 3600_000).toISOString(), 'registering', 1],
    ['p-late', 'Play late', 1, 1, old, 'registering', 0]);
  ins('INSERT INTO organizer_chip_sessions VALUES (?,?,?,?,?,?,?)',
    ['s-old', 2, 5, 't9', 400, 'open', old], ['s-new', 2, 6, 't9', 400, 'open', fresh], ['s-closed', 2, 7, 't9', 0, 'closed', old]);
  ins('INSERT INTO organizer_chip_buybacks VALUES (?,?,?,?,?,?,?)',
    ['b-reported', 2, 5, 1000, 'reported', null, old], ['b-paid', 2, 5, 1000, 'paid', null, old], ['b-accepted', 2, 5, 1000, 'requested', old, old], ['b-pending', 2, 5, 1000, 'requested', null, old], ['b-new', 2, 5, 1000, 'requested', null, fresh]);
  ins('INSERT INTO organizer_session_credits VALUES (?,?,?,?,?,?)', ['c-active', 2, 5, 500, 'active', old], ['c-paid', 2, 5, 500, 'paid', old]);
  ins('INSERT INTO organizer_funding_requests VALUES (?,?,?,?,?,?,?)',
    ['f-offered', 2, 5, 900, 'offered', 1, old], ['f-no-checkout', 2, 5, 900, 'offered', 0, old]);
  return db;
}

const ids = (rows, key = 'id') => rows.map((r) => r[key]);

test('each group reports only the rows that are stuck', () => {
  const { groups, total, errors } = listStuckFlows(seededDb(), NOW);
  assert.deepEqual(errors, {});
  assert.deepEqual(ids(groups.disputedSpinRounds), ['r-disputed']);
  assert.deepEqual(ids(groups.committedSpinRounds), ['r-committed-old']);
  assert.deepEqual(ids(groups.pausedChipEvents), ['e-paused']);
  assert.deepEqual(ids(groups.chipEventsPastStart), ['e-late']);
  assert.equal(groups.chipEventsPastStart[0].run_id, 'run-shown', 'a row with Cancel & refund carries its run');
  assert.deepEqual(ids(groups.openChipSessions, 'session_id'), ['s-old']);
  assert.deepEqual(ids(groups.waitingBuybacks), ['b-reported', 'b-accepted', 'b-pending']);
  assert.ok(groups.waitingBuybacks[1].processing_at);
  assert.equal(groups.waitingBuybacks[2].processing_at, null);
  assert.deepEqual(ids(groups.openSessionCredits), ['c-active']);
  assert.deepEqual(ids(groups.offeredFunding), ['f-offered']);
  assert.equal(total, 10);
});

test('Play Money events running for more than 12 hours are listed and marked as Play Money', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE tournaments (id TEXT, name TEXT, owner_id INTEGER, entrants INTEGER, start_at TEXT, status TEXT, chip_economy INTEGER, run_id TEXT NOT NULL DEFAULT 'run-shown')`);
  const hoursAgo = (h) => new Date(NOW - h * 3600_000).toISOString();
  const st = db.prepare('INSERT INTO tournaments (id,name,owner_id,entrants,start_at,status,chip_economy) VALUES (?,?,?,?,?,?,?)');
  for (const row of [
    ['p-dead', 'Dead', null, 9, hoursAgo(72), 'running', 0], ['p-null', 'No flag', null, 3, hoursAgo(13), 'running', null],
    ['p-fresh', 'Fresh', null, 9, hoursAgo(11), 'running', 0], ['p-done', 'Done', null, 9, hoursAgo(72), 'completed', 0],
    ['c-dead', 'Chip running', 2, 9, hoursAgo(72), 'running', 1],
    // Saved with a time-zone offset: ten hours old, though its text sorts before the cutoff.
    ['p-offset', 'Offset', null, 9, new Date(NOW - 10 * 3600_000 - 5 * 3600_000).toISOString().replace('.000Z', '-05:00'), 'running', 0],
    ['p-offset-dead', 'Offset dead', null, 9, new Date(NOW - 20 * 3600_000 + 2 * 3600_000).toISOString().replace('.000Z', '+02:00'), 'running', 0],
  ]) st.run(...row);
  const { groups, stalePlayMoneyAfterHours } = listStuckFlows(db, NOW);
  assert.equal(STALE_PLAY_MONEY_AFTER_MS, 12 * 3600_000);
  assert.equal(stalePlayMoneyAfterHours, 12);
  assert.deepEqual(ids(groups.stalePlayMoneyEvents), ['p-dead', 'p-offset-dead', 'p-null'], 'oldest first, by instant');
  assert.ok(groups.stalePlayMoneyEvents.every((row) => row.wallet === 'Play Money'));
  assert.ok(groups.stalePlayMoneyEvents.every((row) => row.run_id === 'run-shown'), 'a row with Cancel & refund carries its run');
  const panel = readFileSync(new URL('../src/components/AdminStuckFlows.tsx', import.meta.url), 'utf8');
  assert.match(panel, /key: 'stalePlayMoneyEvents', title: 'Play Money events running for over 12 hours'/);
  assert.match(panel, /if \(key === 'stalePlayMoneyEvents'\) \{\s*return <button[^>]*onClick=\{\(\) => \{ if \(window\.confirm\(/);
});

test('a database without the Cash Chip tables reports the gap instead of failing', () => {
  const result = listStuckFlows(new DatabaseSync(':memory:'), NOW);
  assert.equal(result.total, 0);
  assert.match(result.errors.disputedSpinRounds, /no such table/);
  assert.throws(() => listStuckFlows(new DatabaseSync(':memory:'), NaN), TypeError);
});

test('the admin route, the Cash Chip cancel and the panel are wired', () => {
  const server = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /if \(p === '\/api\/admin\/stuck-flows' && req\.method === 'GET'\) \{\s*const a = requireAdmin\(req, res\); if \(!a\) return;\s*return json\(res, 200, listStuckFlows\(db, Date\.now\(\)\)\);/);
  assert.match(server, /if \(t\.chip_economy\) \{\s*if \(t\.status !== 'registering'\) return json\(res, 409,/);
  assert.match(server, /const \{ refunded \} = organizerChipEvents\.cancelEvent\(\{ organizerId: t\.owner_id, tournamentId: id \}\);/);
  const admin = readFileSync(new URL('../src/pages/Admin.tsx', import.meta.url), 'utf8');
  assert.match(admin, /\{section === 'stuck' && <AdminStuckFlows \/>\}/);
});

test('both Admin panels offer only supported decisions for each buyback state', async () => {
  const { buybackActions } = await import('../src/lib/buybackActions.ts');
  for (const state of ['reported', 'disputed']) {
    assert.deepEqual(buybackActions({ state }).map(a => [a.label, a.resolution]),
      [['Confirm paid', 'paid'], ['Return chips', 'refund']]);
  }
  assert.deepEqual(buybackActions({ state: 'requested', processing_at: '2026-01-05' }).map(a => a.resolution), ['refund']);
  for (const state of ['requested', 'paid', 'rejected']) assert.deepEqual(buybackActions({ state }), []);
});
