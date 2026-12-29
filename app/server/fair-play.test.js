// SPDX-License-Identifier: AGPL-3.0-only
// Signals from recorded hands, cases, and warnings, timed bans and appeals.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { startServer, writeFixture } from './test-helpers.js';
import { createFairPlay, ensureFairPlay } from './fair-play.js';
import { flowsOf, readFairPlay, RULES } from './fair-play-read.js';

const NOW = Date.parse('2026-06-10T12:00:00Z');
const stamp = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

function floor() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, nick TEXT, password TEXT);
    CREATE TABLE play_rotation_bots (position INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE); INSERT INTO play_rotation_bots VALUES (0, 8);
    CREATE TABLE hands (id INTEGER PRIMARY KEY AUTOINCREMENT, hand_id TEXT, table_id TEXT, tournament_id TEXT, players TEXT, meta TEXT, created_at TEXT);
    CREATE TABLE shared_seats (user_a INTEGER, user_b INTEGER);
    INSERT INTO users VALUES (1,'Ana','s:h'),(2,'Bob','s:h'),(3,'Cy','s:h'),(8,'OldBot','s:h'),(9,'Bot','nohash')`);
  ensureFairPlay(db);
  let n = 0;
  const hand = (seats, { table = 't1', at = NOW - 3_600_000, tournament = null, bb = 100 } = {}) => db.prepare('INSERT INTO hands (hand_id, table_id, tournament_id, players, meta, created_at) VALUES (?,?,?,?,?,?)')
    .run(`h${++n}`, table, tournament, JSON.stringify(seats.map(([id, totalBet, win, folded = false]) => ({ id, totalBet, win, folded, inHand: true }))), JSON.stringify({ blinds: { bb } }), stamp(at));
  const read = () => readFairPlay(db, { now: NOW });
  return { db, hand, read };
}

test('a loss is shared out over the winners by what each gained', () => {
  const flows = flowsOf([{ id: 1, totalBet: 90, win: 0, folded: true }, { id: 2, totalBet: 90, win: 150 }, { id: 3, totalBet: 90, win: 120 }]);
  assert.deepEqual(flows, [{ from: 1, to: 2, chips: 60, folded: true }, { from: 1, to: 3, chips: 30, folded: true }]);
});

test('chips that go one way are a signal, an even game is not', () => {
  const s = floor();
  for (let i = 0; i < 10; i += 1) { s.hand([[1, 1500, 0], [2, 1500, 3000]]); s.hand([[1, 1500, i % 2 ? 0 : 3000], [3, 1500, i % 2 ? 3000 : 0]]); }
  const { signals, hands } = s.read();
  assert.equal(hands, 20);
  assert.equal(signals.length, 1);
  const [{ kind, a, b, strength, facts }] = signals;
  assert.deepEqual([kind, a, b, strength, facts.from, facts.to, facts.blinds, facts.share], ['chip_flow', 1, 2, 1, 1, 2, 150, 100]);
  assert.equal(facts.evidence.length, 10);
  s.db.exec('INSERT INTO shared_seats VALUES (1, 2)');
  assert.equal(s.read().signals[0].strength, 2, 'the same connection makes it stronger');
});

test('paying in a lot and then folding counts, and events, bots and old hands without blinds do not', () => {
  const s = floor();
  for (let i = 0; i < RULES.paidThenFoldedHands; i += 1) s.hand([[1, 2500, 0, true], [2, 2500, 5000]]);
  for (let i = 0; i < 20; i += 1) {
    s.hand([[2, 9000, 0], [3, 9000, 18000]], { tournament: 'x' });
    s.hand([[3, 9000, 0], [9, 9000, 18000]]);
    s.hand([[3, 9000, 0], [8, 9000, 18000]]);
    s.hand([[1, 9000, 0], [3, 9000, 18000]], { bb: null });
  }
  const { signals } = s.read();
  assert.deepEqual(signals.map((x) => [x.kind, x.a, x.b, x.facts.paidThenFolded]), [['chip_flow', 1, 2, 3]]);
});

test('always together, and very long play', () => {
  const s = floor();
  for (let i = 0; i < 120; i += 1) s.hand([[1, 100, i % 2 ? 200 : 0], [2, 100, i % 2 ? 0 : 200]], { table: `t${i % 4}`, at: NOW - 17 * 3_600_000 + i * 8.5 * 60_000 });
  const kinds = s.read().signals.map((x) => x.kind);
  assert.deepEqual(kinds, ['always_together', 'long_play', 'long_play']);
  assert.equal(s.read().signals[1].facts.hours, 17);
});

test('a cleared pair returns only for later hands, and older hands are left out', () => {
  const s = floor();
  for (let i = 0; i < 12; i += 1) s.hand([[1, 1500, 0], [2, 1500, 3000]], { at: NOW - 9 * 86_400_000 });
  assert.deepEqual(s.read().signals, []);
  for (let i = 0; i < 12; i += 1) s.hand([[1, 1500, 0], [2, 1500, 3000]]);
  const { lastHand, signals } = s.read();
  assert.equal(signals.length, 1);
  s.db.prepare("INSERT INTO fair_signals (kind, user_a, user_b, strength, facts, first_at, last_at, last_hand, up_to_hand, status) VALUES ('chip_flow',1,2,1,'{}','','',?,?,'cleared')").run(lastHand, lastHand);
  assert.deepEqual(s.read().signals, []);
  for (let i = 0; i < 12; i += 1) s.hand([[1, 1500, 0], [2, 1500, 3000]]);
  assert.equal(s.read().signals[0].facts.hands, 12);
});

test('clearing one signal leaves the other signal of the same pair', () => {
  const s = floor();
  for (let i = 0; i < 120; i += 1) s.hand([[1, 1500, 0], [2, 1500, 3000]], { table: `t${i % 4}` });
  const { lastHand, signals } = s.read();
  assert.deepEqual(signals.map((x) => x.kind), ['chip_flow', 'always_together']);
  s.db.prepare("INSERT INTO fair_signals (kind, user_a, user_b, strength, facts, first_at, last_at, last_hand, up_to_hand, status) VALUES ('chip_flow',1,2,1,'{}','','',?,?,'cleared')").run(lastHand, lastHand);
  assert.deepEqual(s.read().signals.map((x) => x.kind), ['always_together']);
});

test('a pair cleared as always together is measured again only by what both played since', () => {
  const s = floor();
  const together = (n) => { for (let i = 0; i < n; i += 1) s.hand([[1, 100, i % 2 ? 200 : 0], [2, 100, i % 2 ? 0 : 200]], { table: `t${i % 4}` }); };
  together(150);
  const { lastHand } = s.read();
  s.db.prepare("INSERT INTO fair_signals (kind, user_a, user_b, strength, facts, first_at, last_at, last_hand, up_to_hand, status) VALUES ('always_together',1,2,1,'{}','','',?,?,'cleared')").run(lastHand, lastHand);
  assert.deepEqual(s.read().signals, []);
  together(110);
  const [found] = s.read().signals;
  assert.deepEqual([found?.kind, found?.facts.hands, found?.facts.share], ['always_together', 110, 100]);
  for (let i = 0; i < 40; i += 1) s.hand([[1, 100, 200], [3, 100, 0]]);
  assert.deepEqual(s.read().signals.filter((x) => x.kind === 'always_together'), [], 'hands without each other still count');
});

test('a signal handled while a scan reads does not come back from the same hands', () => {
  const s = floor();
  let time = NOW;
  const fairPlay = createFairPlay({ db: s.db, now: () => time });
  const open = () => s.db.prepare("SELECT COUNT(*) AS n FROM fair_signals WHERE status = 'open'").get().n;
  const flow = () => { for (let i = 0; i < 12; i += 1) s.hand([[1, 1500, 0], [2, 1500, 3000]]); };
  const at = () => new Date(time).toISOString();
  flow();
  fairPlay.store(s.read(), at());
  assert.equal(open(), 1);
  time += 3_600_000;
  s.hand([[1, 100, 0], [3, 100, 200]]); // Play goes on, so this scan ends at a later hand.
  const startedAt = at(), read = s.read();
  time += 1000;
  s.db.prepare("UPDATE fair_signals SET status = 'cleared', up_to_hand = last_hand, decided_at = ?").run(at());
  time += 1000;
  fairPlay.store(read, startedAt);
  assert.equal(open(), 0);
  time += 3_600_000;
  flow();
  fairPlay.store(s.read(), at());
  assert.equal(open(), 1, 'later hands count again');
});

let srv, admin, ana, bob;
const FP = '/api/admin/fair-play';
const register = async (login) => (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } })).data;
const signIn = (login) => srv.post('/api/auth/login', { body: { login, password: 'secret12' } });
const act = (id, body) => srv.post(`/api/admin/users/${id}`, { token: admin, body });
const post = (path, body = {}, token = admin) => srv.post(path, { token, body });
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin', 'admin123');
  ana = await register('fp_ana'); bob = await register('fp_bob');
});
after(async () => { await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); });

test('a timed ban says why and until when, takes one appeal, and an accepted appeal opens the account', async () => {
  const { id } = ana.user;
  assert.equal((await act(id, { action: 'ban', reason: 'Dumping', days: 0 })).status, 400);
  assert.equal((await act(id, { action: 'ban', reason: 'Dumping', days: 7, message: 'Seven days for passing chips.' })).status, 200);
  assert.equal((await srv.get('/api/me', { token: ana.token })).status, 401, 'signed out at once');
  const locked = await signIn('fp_ana');
  assert.equal(locked.status, 403);
  const { lock } = locked.data;
  assert.equal(lock.message, 'Seven days for passing chips.');
  assert.ok(!JSON.stringify(locked.data).includes('Dumping'), 'the internal reason stays inside');
  assert.ok(Date.parse(lock.until) > Date.now() + 6 * 86_400_000);
  assert.equal((await srv.post('/api/auth/login', { body: { login: 'fp_ana', password: 'wrong' } })).data.lock, undefined);
  assert.equal((await srv.post('/api/auth/appeal', { body: { ticket: 'guess', text: 'Please look again at this' } })).status, 403);
  assert.equal((await srv.post('/api/auth/appeal', { body: { ticket: lock.ticket, text: 'short' } })).status, 400);
  assert.equal((await srv.post('/api/auth/appeal', { body: { ticket: lock.ticket, text: 'We are brothers and play for fun.' } })).status, 200);
  const again = (await signIn('fp_ana')).data.lock;
  assert.deepEqual([again.appeal, again.ticket], ['open', null], 'one appeal for each ban');
  const { appeals } = (await srv.get(FP, { token: admin })).data;
  assert.equal(appeals[0].appeal, 'We are brothers and play for fun.');
  assert.equal((await srv.get('/api/admin/attention', { token: admin })).data.openAppeals, 1);
  assert.equal((await post(`/api/admin/sanctions/${appeals[0].id}/appeal`, { accept: true, answer: '' })).status, 400);
  assert.equal((await post(`/api/admin/sanctions/${appeals[0].id}/appeal`, { accept: true, answer: 'Agreed, welcome back.' })).status, 200);
  assert.equal((await signIn('fp_ana')).status, 200);
  const [row] = (await srv.get(`/api/admin/users/${id}/sanctions`, { token: admin })).data.sanctions;
  assert.deepEqual([row.appeal_status, row.lifted_by], ['accepted', 'admin']);
  assert.equal((await srv.get(`/api/admin/users/${id}/sanctions`, { token: admin })).data.banned, false);
});

test('an appeal follows a changed ban, ends with it, and nobody can crowd it out', async () => {
  const cy = await register('fp_cy'), dan = await register('fp_dan');
  const rows = async () => (await srv.get(`/api/admin/users/${cy.user.id}/sanctions`, { token: admin })).data.sanctions;
  const ticketOf = async (login) => (await signIn(login)).data.lock.ticket;
  const appeal = (ticket, text) => srv.post('/api/auth/appeal', { body: { ticket, text } });
  await act(cy.user.id, { action: 'ban', reason: 'First' }); await act(dan.user.id, { action: 'ban', reason: 'First' });
  const first = await ticketOf('fp_cy');
  await ticketOf('fp_dan');
  const second = await ticketOf('fp_cy');
  assert.equal((await appeal(first, 'Please look again at this')).status, 403, 'one ticket for each account');
  assert.equal((await appeal(second, 'x'.repeat(20_000))).status, 413);
  assert.equal((await appeal(second, 'Please look again at this')).status, 200);
  await act(cy.user.id, { action: 'ban', reason: 'Second', days: 3 });
  assert.deepEqual((await rows()).map((r) => [r.reason, r.appeal_status]), [['Second', 'open'], ['First', null]]);
  assert.equal((await post(`/api/admin/sanctions/${(await rows())[0].id}/appeal`, { accept: true, answer: 'Agreed.' })).status, 200);
  assert.equal((await signIn('fp_cy')).status, 200, 'an accepted appeal opens the account');
  await act(cy.user.id, { action: 'ban', reason: 'Third' });
  await appeal(await ticketOf('fp_cy'), 'Please look again at this');
  await act(cy.user.id, { action: 'unban', reason: 'Settled' });
  assert.equal((await rows())[0].appeal_status, 'ended');
  assert.deepEqual((await srv.get(FP, { token: admin })).data.appeals, []);
});

test('a ban ends by itself, a new one replaces it, and undoing one closes its row', async () => {
  const { id } = bob.user;
  const rows = async () => (await srv.get(`/api/admin/users/${id}/sanctions`, { token: admin })).data.sanctions;
  await act(id, { action: 'ban', reason: 'First', days: 1 });
  await act(id, { action: 'ban', reason: 'Second' });
  assert.deepEqual((await rows()).map((r) => [r.reason, r.ends_at === null, Boolean(r.lifted_at)]), [['Second', true, false], ['First', false, true]]);
  await act(id, { action: 'unban', reason: 'Settled' });
  await act(id, { action: 'ban', reason: 'Third', days: 1 });
  const undo = (await srv.get('/api/admin/audit', { token: admin })).data;
  const audit = (undo.rows ?? undo.audit ?? undo.log).find((r) => r.action === 'ban' && r.detail.includes('Third'));
  assert.equal((await post(`/api/admin/audit/${audit.id}/undo`)).status, 200);
  assert.ok((await rows())[0].lifted_at);
  assert.equal((await signIn('fp_bob')).status, 200);
  await act(id, { action: 'ban', reason: 'Fourth', days: 1 });
  writeFixture(srv.dataDir, (db) => db.exec("UPDATE sanctions SET ends_at = '2020-01-01T00:00:00.000Z' WHERE reason = 'Fourth'"));
  const until = Date.now() + 25_000;
  while ((await signIn('fp_bob')).status !== 200) { assert.ok(Date.now() < until, 'the ban did not end'); await new Promise((resolve) => setTimeout(resolve, 500)); }
  assert.equal((await rows())[0].lifted_by, 'system');
});

test('a case keeps players, hands, notes and warnings together and closes its report', async () => {
  const token = (await signIn('fp_bob')).data.token;
  writeFixture(srv.dataDir, (db) => {
    const put = db.prepare("INSERT INTO hands (hand_no, hand_id, table_id, players, meta) VALUES (1, ?, 'cash-x', ?, '{\"blinds\":{\"bb\":100}}')");
    for (let i = 0; i < 10; i += 1) put.run(`fp-${i}`, JSON.stringify([{ id: ana.user.id, totalBet: 2000, win: 0, inHand: true }, { id: bob.user.id, totalBet: 2000, win: 4000, inHand: true }]));
    db.prepare("INSERT INTO reports (reporter_id, target_id, reason, hand_id) VALUES (?,?,'collusion','fp-1')").run(bob.user.id, ana.user.id);
  });
  assert.equal((await srv.get(FP, { token })).status, 403);
  assert.equal((await post(`${FP}/scan`)).status, 200);
  const { signals } = (await srv.get(FP, { token: admin })).data;
  assert.deepEqual([signals.length, signals[0].kind, signals[0].facts.from], [1, 'chip_flow', ana.user.id]);
  assert.equal((await post(`${FP}/cases`, { title: 'Nobody' })).status, 400);
  const reports = (await srv.get('/api/admin/reports?status=open', { token: admin })).data.reports;
  const { id } = (await post(`${FP}/cases`, { title: 'Ana and Bob', signalId: signals[0].id, reportId: reports[0].id })).data;
  assert.equal((await post(`${FP}/signals/${signals[0].id}/clear`)).status, 409, 'it is in a case now');
  assert.equal((await post(`${FP}/cases/${id}/items`, { kind: 'hand', ref: 'no-such-hand' })).status, 404);
  assert.equal((await post(`${FP}/cases/${id}/items`, { kind: 'hand', ref: 'fp-2' })).status, 200);
  assert.equal((await post(`${FP}/cases/${id}/items`, { kind: 'note', text: 'Same evening, same table.' })).status, 200);
  assert.equal((await act(ana.user.id, { action: 'warn', reason: 'Chip passing', caseId: id })).status, 400, 'a warning needs its text');
  assert.equal((await act(ana.user.id, { action: 'warn', reason: 'Chip passing', message: 'Please play only for yourself.', caseId: id })).status, 200);
  const found = (await srv.get(`${FP}/cases/${id}`, { token: admin })).data;
  assert.deepEqual(found.items.map((item) => item.kind), ['player', 'player', 'signal', 'report', 'hand', 'hand', 'note']);
  assert.equal(found.sanctions[0].kind, 'warning');
  assert.equal((await post(`${FP}/cases/${id}/close`, { decision: 'warned', summary: 'First time, warned.' })).status, 200);
  assert.equal((await srv.get('/api/admin/reports?status=resolved', { token: admin })).data.total, 1);
  assert.equal((await post(`${FP}/cases/${id}/items`, { kind: 'note', text: 'late' })).status, 409);
  assert.equal((await post(`${FP}/cases/${id}/reopen`, { summary: 'New hands' })).status, 200);
  await post(`${FP}/scan`);
  assert.equal((await srv.get(FP, { token: admin })).data.signals.length, 0, 'hands already in a case are not news');
});
