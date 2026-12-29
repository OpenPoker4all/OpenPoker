// SPDX-License-Identifier: AGPL-3.0-only
// The daily close: every day the wallets balance or the difference is named, and a second administrator for large amounts.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApprovals, OFF_DELAY_MS } from './control-approvals.js';
import { createIssueLimits } from './control-issue.js';
import { createDailyClose } from './daily-close.js';
import { openFixtureDb, startServer, writeFixture } from './test-helpers.js';

const DAY = 86_400_000;

function books(file = ':memory:', routes = { json: () => {}, requireAdmin: () => {} }) {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, nick TEXT, balance INTEGER DEFAULT 0, tickets INTEGER DEFAULT 0, gems INTEGER DEFAULT 0);
    CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, kind TEXT, currency TEXT, amount INTEGER);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY, actor TEXT, action TEXT, detail TEXT);
    CREATE TABLE organizer_billing_accounts (user_id INTEGER PRIMARY KEY, balance_cents INTEGER);
    CREATE TABLE organizer_billing_ledger (id INTEGER PRIMARY KEY, user_id INTEGER, amount_cents INTEGER);
    INSERT INTO users (id, nick, balance, tickets) VALUES (1, 'Ana', 777, 3), (2, 'Bob', 100, 0)`);
  const clock = { at: Date.parse('2026-06-10T00:00:30Z') };
  const close = createDailyClose({ db, readBody: () => {}, now: () => clock.at, ...routes });
  const move = (userId, kind, currency, amount, column, delta) => {
    db.prepare('INSERT INTO transactions (user_id, kind, currency, amount) VALUES (?,?,?,?)').run(userId, kind, currency, amount);
    db.prepare(`UPDATE users SET ${column} = ${column} + ? WHERE id = ?`).run(delta, userId);
  };
  const nextDay = async (days = 1) => { clock.at += days * DAY; return close.closeWhenDue(); };
  const last = () => { const row = db.prepare('SELECT * FROM daily_closes ORDER BY id DESC').get(); return { ...row, ...JSON.parse(row.report) }; };
  return { db, clock, close, move, nextDay, last };
}

test('the first close notes what is there, and a day with every movement recorded balances', async () => {
  const s = books();
  assert.equal(await s.close.closeWhenDue(), true);
  assert.deepEqual([s.last().status, s.last().day], ['start', '2026-06-09'], 'old differences are the starting point, not news');
  assert.equal(await s.close.closeWhenDue(), false, 'a day is closed once');
  s.move(1, 'win', 'USD', 500, 'balance', 500);
  s.move(1, 'campaign', 'PLAY', 3, 'balance', 300);
  s.move(2, 'buyin', 'USD', -100, 'balance', -100);
  s.move(2, 'ocean_gems', 'GEM', 2, 'gems', 2);
  s.db.exec("INSERT INTO users (id, nick, tickets) VALUES (3, 'New', 5)");
  await s.nextDay();
  const { status, totals, kinds, gaps } = s.last();
  assert.deepEqual([status, gaps], ['balanced', []]);
  assert.deepEqual(totals.balance, { opening: 877, moved: 700, starting: 0, gap: 0, closing: 1577 });
  assert.equal(totals.tickets.starting, 5, 'the tickets an account starts with are named, not a difference');
  assert.deepEqual(kinds.find((row) => row.kind === 'campaign'), { wallet: 'balance', kind: 'campaign', count: 1, received: 300, paid: 0 });
});

test('a balance that changed without a record is named once, with who and how much', async () => {
  const s = books();
  await s.close.closeWhenDue();
  s.db.exec('UPDATE users SET balance = balance + 40 WHERE id = 1; UPDATE users SET tickets = 9 WHERE id = 2');
  s.db.prepare("INSERT INTO transactions (user_id, kind, currency, amount) VALUES (2, 'win', 'USD', 25)").run();
  await s.nextDay(3);
  const close = s.last();
  assert.deepEqual([close.status, close.day, close.gapCount], ['difference', '2026-06-12', 3], 'after a pause one close covers all days');
  assert.deepEqual(close.gaps, [
    { userId: 1, nick: 'Ana', wallet: 'balance', expected: 777, actual: 817, gap: 40 },
    { userId: 2, nick: 'Bob', wallet: 'balance', expected: 125, actual: 100, gap: -25 },
    { userId: 2, nick: 'Bob', wallet: 'tickets', expected: 0, actual: 9, gap: 9 }]);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'close_difference'").get().n, 1);
  await s.nextDay();
  assert.equal(s.last().status, 'balanced', 'the next day starts from what is there');
});

test('the day so far balances when a scheduled close is saved while it is read', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'daily-close-'));
  let answer = null;
  const s = books(join(folder, 'books.db'), { json: (_res, _status, body) => { answer = body.close; }, requireAdmin: () => ({ login: 'admin' }) });
  try {
    s.db.exec('PRAGMA journal_mode = WAL');
    await s.close.closeWhenDue();
    s.move(1, 'win', 'USD', 100, 'balance', 100);
    const asked = s.close.handle({ method: 'GET' }, {}, new URL('http://x/api/admin/closes/now'));
    s.db.exec(`BEGIN;
      INSERT INTO daily_closes (day, closed_at, to_tx, status, report) SELECT '2026-06-10', '2026-06-11T00:00:30.000Z', MAX(id), 'balanced', '{"books":[]}' FROM transactions;
      UPDATE close_wallets SET balance = (SELECT balance FROM users WHERE id = user_id);
      COMMIT`);
    await asked;
    assert.deepEqual([answer.status, answer.gaps], ['balanced', []]);
  } finally { s.db.close(); rmSync(folder, { recursive: true, force: true }); }
});

test("an organizer's book is compared with its own ledger, and an old difference is not news", async () => {
  const s = books();
  s.db.exec('INSERT INTO organizer_billing_accounts VALUES (1, 900); INSERT INTO organizer_billing_ledger (user_id, amount_cents) VALUES (1, 800)');
  await s.close.closeWhenDue();
  await s.nextDay();
  assert.equal(s.last().status, 'balanced');
  assert.equal(s.last().books[0].gaps.length, 1, 'it stays visible');
  s.db.exec('UPDATE organizer_billing_accounts SET balance_cents = 950');
  await s.nextDay();
  assert.deepEqual([s.last().status, s.last().newBookGaps], ['difference', 1]);
});

test('a second administrator raises what one person may create today, and nobody approves themselves', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT, nick TEXT, is_admin INTEGER, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY, actor TEXT, action TEXT, detail TEXT, created_at TEXT DEFAULT '2026-01-01 00:00:00');
    INSERT INTO users (id, login, nick, is_admin) VALUES (1, 'one', 'One', 1)`);
  let now = Date.parse('2026-06-10T10:00:00Z'), setting = null, actor;
  const answers = [];
  const issue = createIssueLimits({ db, now: () => now, allowance: (...who) => approvals.allowance(...who) });
  const approvals = createApprovals({ db, now: () => now, limits: issue.summary(), json: (_res, status, body) => answers.push({ status, ...body }),
    readBody: async (req) => req.body, requireAdmin: () => actor, getSetting: () => setting, setSetting: (_key, value) => { setting = value; } });
  const one = { id: 1, login: 'one' }, two = { id: 2, login: 'two' };
  const call = async (who, path, body) => {
    actor = who;
    await approvals.handle({ method: body ? 'POST' : 'GET', body }, {}, new URL(`http://x/api/admin/approvals${path}`));
    return answers.at(-1);
  };
  const million = (n) => [{ currency: 'USD', amount: n * 1_000_000 * 100 }];
  const check = (who, n) => issue.check(who, million(n), { confirmed: true })?.body.code ?? null;
  assert.equal((await call(one, '/setting', { on: true })).status, 409, 'one administrator alone would lock themselves out');
  db.exec("INSERT INTO users (id, login, nick, is_admin) VALUES (2, 'two', 'Two', 1)");
  assert.equal(check(one, 5), null, 'off by default');
  assert.equal((await call(one, '/setting', { on: true })).status, 200);
  assert.deepEqual([check(one, 1), check(one, 2), check(one, 11)], [null, 'needs_approval', 'daily_limit']);
  issue.record(one, million(1), 'credit');
  assert.equal(issue.check(one, [{ currency: 'USD', amount: 100 }], { confirmed: true }).body.code, 'needs_approval', 'many small amounts add up');
  assert.equal(check(two, 1), null, 'each has an own line');
  assert.equal((await call(one, '', { currency: 'PLAY', amount: 5, reason: 'Festival prizes' })).status, 400, 'promised chips count as Play Money');
  assert.equal((await call(one, '', { currency: 'USD', amount: 2_000_000, reason: 'Festival prizes' })).status, 200);
  assert.equal((await call(one, '', { currency: 'USD', amount: 1, reason: 'Festival prizes' })).status, 409);
  assert.equal((await call(one, '/1/approve', {})).status, 403);
  db.exec("INSERT INTO audit_log (actor, action, detail, created_at) VALUES ('one', 'resetpw', 'user 2', '2026-06-10 09:00:00')");
  assert.equal((await call(two, '/1/approve', {})).status, 403, 'an account someone just took over cannot approve');
  db.exec("UPDATE audit_log SET created_at = '2026-06-01 09:00:00' WHERE action = 'resetpw'");
  assert.equal((await call(two, '/1/approve', {})).status, 200);
  assert.equal((await call(two, '/1/approve', {})).status, 409);
  assert.deepEqual([check(one, 2), check(one, 3)], [null, 'needs_approval']);
  now += DAY;
  assert.equal(check(one, 2), 'needs_approval', 'an approval is for its own day');
  await call(one, '/setting', { on: false });
  assert.equal(check(one, 2), 'needs_approval', 'switching it off takes a day');
  now += OFF_DELAY_MS;
  assert.equal(check(one, 2), null);
  assert.equal((await call(one, '', null)).on, false);
});

let srv, admin, player;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin', 'admin123');
  player = (await srv.post('/api/auth/register', { body: { login: 'dc_player', nick: 'DC player', password: 'secret12' } })).data;
});
after(async () => { await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); });

test('over HTTP: a day of real play balances, a silent change shows, and it is explained once', async () => {
  const now = async () => (await srv.get('/api/admin/closes/now', { token: admin })).data.close;
  assert.equal((await srv.get('/api/admin/closes', { token: player.token })).status, 403);
  assert.equal((await now()).status, 'start');
  writeFixture(srv.dataDir, (db) => {
    const { m } = db.prepare('SELECT MAX(id) AS m FROM transactions').get();
    db.prepare("INSERT INTO daily_closes (day, closed_at, to_tx, status, report) VALUES ('2020-01-01', '2020-01-01T00:00:00.000Z', ?, 'start', '{\"totals\":{},\"gapCount\":0,\"newBookGaps\":0,\"books\":[]}')").run(m);
    db.exec('INSERT INTO close_wallets SELECT id, balance, tickets, gems FROM users');
  });
  const plugin = (await srv.get('/api/plugins/slots')).data.plugins[0];
  const id = plugin.slug ?? plugin.id;
  for (let spin = 0; spin < 5; spin += 1) assert.equal((await srv.post(`/api/plugins/slots/${id}/spin`, { token: player.token, body: { bet: 100 } })).status, 200);
  await srv.post('/api/auth/register', { body: { login: 'dc_second', nick: 'DC second', password: 'secret12' } });
  const played = await now();
  assert.deepEqual([played.status, played.gaps], ['balanced', []], 'spins of a slot plugin are recorded too');
  assert.equal(played.kinds.find((row) => row.kind === 'slots').count, 5);
  writeFixture(srv.dataDir, (db) => db.prepare('UPDATE users SET balance = balance + 7 WHERE id = ?').run(player.user.id));
  const broken = await now();
  assert.deepEqual([broken.status, broken.gaps[0].userId, broken.gaps[0].gap], ['difference', player.user.id, 7]);
  writeFixture(srv.dataDir, (db) => db.prepare("INSERT INTO daily_closes (day, closed_at, to_tx, status, report) VALUES ('2020-01-02', '2020-01-02T00:00:00.000Z', 1, 'difference', ?)").run(JSON.stringify(broken)));
  const [close] = (await srv.get('/api/admin/closes', { token: admin })).data.closes;
  assert.equal((await srv.get('/api/admin/attention', { token: admin })).data.unexplainedCloses, 1);
  assert.equal((await srv.post(`/api/admin/closes/${close.id}/explain`, { token: admin, body: { note: '' } })).status, 400);
  assert.equal((await srv.post(`/api/admin/closes/${close.id}/explain`, { token: admin, body: { note: 'A test wrote it' } })).status, 200);
  assert.equal((await srv.get('/api/admin/attention', { token: admin })).data.unexplainedCloses, 0);
  assert.equal((await srv.get(`/api/admin/closes/${close.id}`, { token: admin })).data.close.note, 'A test wrote it');
  const db = openFixtureDb(srv.dataDir);
  try { assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'explain_close'").get().n, 1); } finally { db.close(); }
});

test('over HTTP: large amounts stop at the second administrator, and support staff reach none of it', async () => {
  const register = async (login) => (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } })).data;
  const second = await register('dc_admin'), staff = await register('dc_staff');
  writeFixture(srv.dataDir, (db) => {
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(second.user.id);
    db.prepare("UPDATE users SET staff_role = 'support' WHERE id = ?").run(staff.user.id);
  });
  const credit = () => srv.post(`/api/admin/users/${player.user.id}`, { token: admin, body: { action: 'credit', amount: 1_500_000 * 100, reason: 'Festival prizes' } });
  assert.equal((await srv.post('/api/admin/approvals/setting', { token: admin, body: { on: true } })).status, 200);
  assert.equal((await credit()).data.code, 'needs_approval');
  assert.equal((await srv.post('/api/admin/approvals', { token: admin, body: { currency: 'USD', amount: 1_000_000, reason: 'Festival prizes' } })).status, 200);
  const [request] = (await srv.get('/api/admin/approvals', { token: admin })).data.requests;
  const approve = (token) => srv.post(`/api/admin/approvals/${request.id}/approve`, { token, body: {} });
  assert.equal((await approve(admin)).status, 403);
  assert.equal((await approve(second.token)).data.code, 'confirm_login', 'a session without a recent password cannot approve');
  const fresh = (await srv.post('/api/auth/login', { body: { login: 'dc_admin', password: 'secret12' } })).data.token;
  assert.equal((await approve(fresh)).status, 200);
  assert.equal((await credit()).status, 200);
  const seen = await srv.get('/api/admin/attention', { token: staff.token });
  assert.equal(seen.status, 200);
  for (const key of ['unexplainedCloses', 'openApprovals', 'openAppeals', 'fairPlaySignals']) assert.ok(!(key in seen.data), key);
  for (const path of ['closes', 'closes/now', 'approvals', 'fair-play', `users/${player.user.id}/sanctions`]) assert.equal((await srv.get(`/api/admin/${path}`, { token: staff.token })).status, 403, path);
  assert.equal((await srv.post(`/api/admin/users/${player.user.id}`, { token: staff.token, body: { action: 'warn', reason: 'Test', message: 'Test message' } })).status, 403);
});
