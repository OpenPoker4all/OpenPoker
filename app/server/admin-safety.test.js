// Admin faults found in the 2026-12-23 review: saving a form could overwrite live balances,
// several actions left no audit row, and a failed count looked like an empty queue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb } from './test-helpers.js';

let srv, db, token;
test.before(async () => {
  srv = await startServer();
  db = openFixtureDb(srv.dataDir);
  token = await srv.login('admin', 'admin123');
});
test.after(async () => { db?.close(); await srv?.stop(); });

const post = (path, body) => srv.post(`/api/admin/${path}`, { token, body });
const get = (path) => srv.get(`/api/admin/${path}`, { token });
const setting = (key) => JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value ?? 'null');
const newUser = async () => (await srv.post('/api/auth/guest', { body: {} })).data.user;
const audits = (action) => db.prepare('SELECT detail FROM audit_log WHERE action=? ORDER BY id DESC').all(action).map((r) => r.detail);

test('the settings API neither lists nor accepts the live jackpot counter', async () => {
  const before = setting('jackpot');
  assert.equal('jackpot' in (await get('settings')).data.settings, false);
  const res = await post('settings', { site_name: 'Changed', jackpot: 1 });
  assert.equal(res.status, 400);
  assert.equal(setting('jackpot'), before);
  assert.notEqual(setting('site_name'), 'Changed', 'a refused save changes nothing');
});

test('settings refuse unknown names and values outside their range', async () => {
  for (const body of [{ typo_key: 'x' }, { showcase_seq: {} }, { mint_bot_total: 0 }, { rake_percent: -50 }, { rake_percent: '5' },
    { rake_cap: 0 }, { bot_speed_ms: 0 }, { maintenance: 'false' }, { site_name: '' }, { default_balance: 1.5 }]) {
    assert.equal((await post('settings', body)).status, 400, JSON.stringify(body));
  }
  assert.equal(setting('typo_key'), null);
});

test('a settings save stores what changed and records the old and new value', async () => {
  assert.equal((await post('settings', { rake_percent: 4 })).status, 200);
  assert.equal(setting('rake_percent'), 4);
  assert.deepEqual(JSON.parse(audits('settings')[0]), { rake_percent: { from: 5, to: 4 } });
  await post('settings', { rake_percent: 5 });
});

test('the jackpot is changed by an amount, with a reason, never below zero', async () => {
  const before = setting('jackpot');
  assert.equal((await post('jackpot', { amount: 500 })).status, 400, 'a reason is required');
  assert.equal((await post('jackpot', { amount: 0, reason: 'nothing' })).status, 400);
  assert.equal((await post('jackpot', { amount: -before - 1, reason: 'too much' })).status, 400);
  const res = await post('jackpot', { amount: 500, reason: 'promotion top-up' });
  assert.equal(res.status, 200);
  assert.equal(res.data.jackpot, before + 500);
  assert.equal(setting('jackpot'), before + 500);
  assert.match(audits('jackpot_adjust')[0], /500.*promotion top-up/);
});

test('a player edit made from an old balance is refused and keeps the winnings', async () => {
  const user = await newUser();
  db.prepare('UPDATE users SET balance=balance+250000 WHERE id=?').run(user.id);
  const res = await post(`users/${user.id}`, { action: 'set', nick: 'Renamed', balance: user.balance + 1, expected: { balance: user.balance } });
  assert.equal(res.status, 409);
  assert.equal(res.data.code, 'user_changed');
  const row = db.prepare('SELECT nick, balance FROM users WHERE id=?').get(user.id);
  assert.deepEqual({ ...row }, { nick: user.nick, balance: user.balance + 250000 });
  assert.equal((await post(`users/${user.id}`, { action: 'set', balance: 77, expected: { balance: user.balance + 250000 } })).status, 200);
  assert.equal(db.prepare('SELECT balance FROM users WHERE id=?').get(user.id).balance, 77);
});

test('every content, table and tournament change leaves an audit row', async () => {
  const start_at = new Date(Date.now() + 9e6).toISOString();
  const table = { id: 'audit-c', name: 'Audit', game: 'holdem', category: 'Gold', sb: 500, bb: 1000, ante: 0, min_buyin: 20000, max_buyin: 100000, seats: 6, speed: 'Normal', enabled: true };
  const steps = [
    ['chat', { message: 'Hello all' }, 'announcement', /Hello all/],
    ['banners', { title: 'Audit banner', enabled: false }, 'save_banner', /Audit banner/],
    ['missions', { id: 'audit-m', title: 'M', reward: 5 }, 'save_mission', /audit-m/],
    ['missions', { id: 'audit-m', reset: true }, 'reset_mission', /audit-m/],
    ['missions', { id: 'audit-m', delete: true }, 'delete_mission', /audit-m/],
    ['tournaments', { id: 'audit-t', name: 'T', buyin: 100, start_at }, 'save_tournament', /audit-t/],
    ['tournaments', { id: 'audit-t', delete: true }, 'delete_tournament', /audit-t/],
    ['tables', table, 'save_table', /audit-c/],
    ['tables', { id: 'audit-c', delete: true }, 'delete_table', /audit-c/],
  ];
  for (const [path, body, action, detail] of steps) {
    const before = audits(action).length;
    assert.equal((await post(path, body)).status, 200, action);
    assert.equal(audits(action).length, before + 1, action);
    assert.match(audits(action)[0], detail);
  }
  const banner = db.prepare("SELECT id FROM banners WHERE title='Audit banner'").get();
  assert.equal((await post('banners', { id: banner.id, delete: true })).status, 200);
  assert.match(audits('delete_banner')[0], new RegExp(String(banner.id)));
});

test('an unreadable count is reported as unknown, never as zero', async () => {
  const healthy = (await get('attention')).data;
  assert.deepEqual(Object.entries(healthy).filter(([, value]) => value === null), []);
  db.exec('ALTER TABLE reports RENAME TO reports_hidden');
  try {
    const res = await get('attention');
    assert.equal(res.status, 200);
    assert.equal(res.data.openReports, null);
    assert.equal(res.data.openSupportRequests, 0, 'the other counts still work');
  } finally { db.exec('ALTER TABLE reports_hidden RENAME TO reports'); }
});

test('users are found by account ID, exact match first', async () => {
  const user = await newUser();
  for (const q of [String(user.id), `#${user.id}`]) {
    const res = await get(`users?q=${encodeURIComponent(q)}`);
    assert.equal(res.data.users[0]?.id, user.id, q);
  }
});

test('transactions and the audit log page back to the oldest row', async () => {
  for (const [path, key] of [['transactions', 'transactions'], ['audit', 'log']]) {
    const insert = path === 'audit'
      ? db.prepare("INSERT INTO audit_log (actor,action,detail) VALUES ('t','page','x')")
      : db.prepare("INSERT INTO transactions (user_id,kind,currency,amount,balance_after,memo) VALUES (1,'page','USD',1,1,'x')");
    for (let i = 0; i < 5; i++) insert.run();
    const first = (await get(`${path}?limit=3`)).data;
    assert.equal(first.hasMore, true);
    const next = (await get(`${path}?limit=1000&before=${first[key].at(-1).id}`)).data;
    assert.equal(next.hasMore, false);
    assert.ok(next[key][0].id < first[key].at(-1).id);
    assert.equal((await get(`${path}?before=x`)).status, 400);
  }
});

test('reports page and filter by status past the first 200', async () => {
  const [a, b] = [await newUser(), await newUser()];
  const insert = db.prepare("INSERT INTO reports (reporter_id,target_id,reason,detail,status) VALUES (?,?,'other',?,?)");
  for (let i = 0; i < 205; i++) insert.run(a.id, b.id, `r${i}`, i < 3 ? 'open' : 'resolved');
  const open = (await get('reports?status=open&limit=2')).data;
  assert.equal(open.reports.length, 2);
  assert.equal(open.total, 3);
  const last = (await get('reports?limit=50&offset=200')).data;
  assert.equal(last.total, 205);
  assert.equal(last.reports.length, 5);
  assert.equal((await get('reports?status=nope')).status, 400);
});

test('the deposit limits can be seen and changed, and stay above zero', async () => {
  assert.ok((await get('settings')).data.settings.deposit_max > 0);
  assert.equal((await post('settings', { deposit_max: 0 })).status, 400);
  assert.equal((await post('settings', { deposit_max: 5000, deposit_daily_max: 9000 })).status, 200);
  assert.deepEqual([setting('deposit_max'), setting('deposit_daily_max')], [5000, 9000]);
});

test('a refused player edit changes nothing at all', async () => {
  const user = await newUser();
  const row = () => db.prepare('SELECT nick, email, balance, tickets, vip_level FROM users WHERE id=?').get(user.id);
  const before = row();
  for (const bad of [{ nick: 'x' }, { email: 'e'.repeat(121) }, { vip_level: -1 }, { tickets: -1 }]) {
    const res = await post(`users/${user.id}`, { action: 'set', balance: before.balance + 100, ...bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.deepEqual(row(), before, JSON.stringify(bad));
  }
});

test('a repeated jackpot change with the same reference is applied once', async () => {
  const before = setting('jackpot');
  const body = { amount: 700, reason: 'retry check', reference: crypto.randomUUID() };
  assert.equal((await post('jackpot', body)).status, 200);
  const again = await post('jackpot', body);
  assert.deepEqual([again.status, again.data.replayed], [200, true]);
  assert.equal(setting('jackpot'), before + 700);
  assert.equal((await post('jackpot', { ...body, amount: 800 })).status, 409);
  assert.equal((await post('jackpot', { ...body, reference: 'x%' })).status, 400);
});

test('a report is closed once', async () => {
  const [a, b] = [await newUser(), await newUser()];
  const id = Number(db.prepare("INSERT INTO reports (reporter_id,target_id,reason,status) VALUES (?,?,'other','open')").run(a.id, b.id).lastInsertRowid);
  assert.equal((await post(`reports/${id}`, { action: 'resolve' })).status, 200);
  assert.equal((await post(`reports/${id}`, { action: 'dismiss' })).status, 409);
  assert.equal(db.prepare('SELECT status FROM reports WHERE id=?').get(id).status, 'resolved');
  assert.equal((await post('reports/99999999', { action: 'dismiss' })).status, 404);
});
