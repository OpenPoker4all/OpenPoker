// SPDX-License-Identifier: AGPL-3.0-only
// High-risk admin actions need a recent password, created value is limited, changes can be undone, and
// the history survives a restore.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { needsConfirmedLogin } from './control-actions.js';
import { createIssueLimits, dailyLimitFrom } from './control-issue.js';
import { createJournal, JOURNAL_NAME } from './control-journal.js';
import { createRecentLogins } from './control-login.js';
import { undoPlan, withUndo } from './control-undo.js';
import { protectAuditLog } from './admin-history.js';
import { openFixtureDb, startServer, writeFixture } from './test-helpers.js';

let srv, admin, stale, player;
const CHIP = 100;
const post = (route, body, token = admin) => srv.post(route, { token, body });
const act = (body, token = admin) => post(`/api/admin/users/${player.user.id}`, body, token);
const credit = (chips, token) => act({ action: 'credit', amount: chips * CHIP, reason: 'control test' }, token);
const read = (work) => { const db = openFixtureDb(srv.dataDir); try { return work(db); } finally { db.close(); } };
const account = () => read((db) => db.prepare('SELECT * FROM users WHERE id = ?').get(player.user.id));
const lastRow = (action) => read((db) => db.prepare('SELECT * FROM audit_log WHERE action = ? ORDER BY id DESC LIMIT 1').get(action));
const undoLast = (action, token = admin) => post(`/api/admin/audit/${lastRow(action).id}/undo`, undefined, token);

before(async () => {
  srv = await startServer();
  stale = (await srv.post('/api/auth/register', { body: { login: 'cc_stale', nick: 'CC stale', password: 'stale-pass1' } })).data.token;
  player = (await srv.post('/api/auth/register', { body: { login: 'cc_player', nick: 'CC player', password: 'secret12' } })).data;
  // Confirmed sign-ins live in memory, so a restart leaves this session signed in but not confirmed.
  await srv.stop();
  const db = openFixtureDb(srv.dataDir);
  db.exec("UPDATE users SET is_admin = 1 WHERE login = 'cc_stale'");
  db.close();
  srv = await startServer({ dataDir: srv.dataDir });
  admin = await srv.login('admin', 'admin123');
});
after(async () => { await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); });

test('an action nobody classified needs a recent password', () => {
  assert.equal(needsConfirmedLogin('POST', '/api/admin/something-new', {}), true);
  assert.equal(needsConfirmedLogin('POST', '/api/admin/users/7', { action: 'something_new' }), true);
  assert.equal(needsConfirmedLogin('POST', '/api/admin/tables', { delete: true }), true);
  assert.equal(needsConfirmedLogin('DELETE', '/api/admin/backups/x', {}), true);
  for (const route of ['/api/admin/backup', '/api/admin/backups/x', '/api/admin/export/users', '/api/admin/export/users/', '/api/admin/export/transactions/x']) assert.equal(needsConfirmedLogin('GET', route), true, route);
  for (const route of ['/api/admin/stats', '/api/admin/audit', '/api/admin/backups']) assert.equal(needsConfirmedLogin('GET', route), false, route);
  assert.equal(needsConfirmedLogin('POST', '/api/admin/users/7', { action: 'mute' }), false);
  assert.equal(needsConfirmedLogin('POST', '/api/admin/tournaments', { gtd: 1e12 }), true, 'a guarantee is paid out');
  assert.equal(needsConfirmedLogin('POST', '/api/admin/users/7/tickets', { action: 'revoke' }), true);
  for (const action of ['ban', 'mute', 'set', 'credit', 'revoke_sessions']) assert.equal(needsConfirmedLogin('POST', '/api/admin/users/7', { action }, (id) => id === 7), true, action);
});

test('an old session cannot take a high-risk action until the password is entered', async () => {
  const refused = [
    await srv.post(`/api/admin/users/${read((db) => db.prepare("SELECT id FROM users WHERE login = 'admin'").get().id)}`, { token: stale, body: { action: 'set', email: 'x@example.com' } }),
    await srv.get('/api/admin/export/users/', { token: stale }),
    await act({ action: 'resetpw', password: 'changed12' }, stale), await act({ action: 'set_admin', admin: true }, stale),
    await post('/api/admin/settings', { maintenance: true }, stale), await srv.get('/api/admin/backup', { token: stale }),
    await srv.get('/api/admin/export/users', { token: stale }), await post('/api/admin/restore', { data: 'x', confirm: 'RESTORE' }, stale),
  ];
  assert.deepEqual(refused.map((res) => [res.status, res.data.code]), refused.map(() => [403, 'confirm_login']));
  assert.equal(account().is_admin, 0);
  assert.equal((await srv.get('/api/admin/stats', { token: stale })).status, 200, 'looking is still allowed');

  assert.equal((await post('/api/admin/confirm-login', { password: 'wrong-one' }, stale)).status, 400);
  assert.equal(lastRow('confirm_login_failed').actor, 'cc_stale');
  assert.equal((await srv.get('/api/admin/export/users', { token: stale })).status, 403);
  assert.equal((await post('/api/admin/confirm-login', { password: 'stale-pass1' }, stale)).status, 200);
  assert.equal((await srv.get('/api/admin/export/users', { token: stale })).status, 200);
  assert.equal((await post('/api/admin/confirm-login', { password: 'secret12' }, player.token)).status, 403, 'players cannot use it');
});

test('a confirmation ends after ten minutes and belongs to one session', () => {
  let now = 0;
  const recent = createRecentLogins({ now: () => now });
  recent.confirm('one');
  assert.deepEqual([recent.isConfirmed('one'), recent.isConfirmed('two'), recent.isConfirmed(null)], [true, false, false]);
  now = 10 * 60 * 1000;
  assert.equal(recent.isConfirmed('one'), false);
});

test('large amounts need a password and the daily total covers every way of creating chips', async () => {
  const db = new DatabaseSync(':memory:');
  let now = Date.parse('2026-12-28T23:59:59Z');
  const limits = createIssueLimits({ db, now: () => now });
  const ADMIN = { id: 1 };
  const of = (chips) => [{ currency: 'USD', amount: chips * CHIP }];
  assert.equal(limits.check(ADMIN, of(1_000_000), { confirmed: false }), null);
  assert.equal(limits.check(ADMIN, of(1_000_001), { confirmed: false }).body.code, 'confirm_login');
  assert.equal(limits.check(ADMIN, of(10_000_000), { confirmed: true }), null);
  assert.equal(limits.check(ADMIN, of(10_000_001), { confirmed: true }).body.code, 'daily_limit');
  assert.equal(limits.check(ADMIN, of(-50_000_000), { confirmed: true }), null, 'taking chips back has no daily limit');
  assert.equal(limits.check(ADMIN, of(-50_000_000), { confirmed: false }).body.code, 'confirm_login');
  limits.record({ id: 1 }, of(9_999_999), 'credit');
  assert.equal(limits.check(ADMIN, of(2), { confirmed: true }).body.code, 'daily_limit');
  now += 1000;
  assert.equal(limits.check(ADMIN, of(2), { confirmed: true }), null, 'a new UTC day starts again');
  db.close();
  assert.throws(() => dailyLimitFrom({ GGPOKER_ADMIN_DAILY_CHIPS: 'lots' }));
  assert.equal(dailyLimitFrom({}), 10_000_000);
});

test('credits, wallet edits, the jackpot and value tickets share the limit on the server', async () => {
  writeFixture(srv.dataDir, (db) => db.prepare("INSERT INTO tournaments (id,name,buyin,start_at,status) VALUES ('cc-event','Dear event',?,'2099-01-01T10:00:00.000Z','registering')").run(2_000_000 * CHIP));
  const start = account().balance;
  assert.equal((await credit(9_000_000)).status, 200);
  const over = [
    await credit(2_000_000), await act({ action: 'set', balance: account().balance + 2_000_000 * CHIP }),
    await post('/api/admin/jackpot', { amount: 2_000_000 * CHIP, reason: 'control test' }),
    await post(`/api/admin/users/${player.user.id}/tickets`, { action: 'grant', kind: 'value', value: 2_000_000 * CHIP, reason: 'control test' }),
    await post(`/api/admin/users/${player.user.id}/tickets`, { action: 'grant', kind: 'seat', targetTournamentId: 'cc-event', reason: 'control test' }),
  ];
  assert.deepEqual(over.map((res) => [res.status, res.data.code]), over.map(() => [409, 'daily_limit']));
  assert.equal(account().balance, start + 9_000_000 * CHIP, 'nothing refused was paid');
  assert.equal((await srv.get('/api/admin/control', { token: admin })).data.limits.issuedTodayChips, 9_000_000);
  // Sent together, only one may use what is left.
  const both = await Promise.all([credit(600_000), credit(600_000)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);
});

test('guarantees and mission rewards count in the daily limit', async () => {
  const srv2 = await startServer();
  try {
    const token = await srv2.login('admin', 'admin123');
    const send = (route, body) => srv2.post(route, { token, body });
    const used = async () => (await srv2.get('/api/admin/control', { token })).data.limits.issuedTodayChips;
    const event = (extra) => send('/api/admin/tournaments', { id: 'gc-event', name: 'Guaranteed', buyin: 1000, start_at: '2099-01-01T10:00:00.000Z', ...extra });
    const saved = () => { const db = openFixtureDb(srv2.dataDir); try { return db.prepare("SELECT gtd FROM tournaments WHERE id='gc-event'").get(); } finally { db.close(); } };

    assert.equal((await event({ gtd: 11_000_000 * CHIP })).data.code, 'daily_limit');
    assert.equal(saved(), undefined, 'a refused event is not saved');
    assert.equal((await event({ gtd: 3_000_000 * CHIP })).status, 200);
    assert.equal(await used(), 3_000_000);
    assert.equal((await event({ gtd: 3_000_000 * CHIP, name: 'Same promise' })).status, 200);
    assert.equal(await used(), 3_000_000, 'an edit that adds nothing counts nothing');
    assert.equal((await event({ gtd: 4_000_000 * CHIP })).status, 200);
    assert.equal(await used(), 4_000_000, 'only the increase counts');
    assert.equal((await event({ gtd: 1.5 })).status, 400);
    const setStatus = (status) => writeFixture(srv2.dataDir, (db) => db.prepare("UPDATE tournaments SET status=? WHERE id='gc-event'").run(status));
    setStatus('running');
    for (const closing of [{ status: 'completed' }, { status: 'cancelled' }, { enabled: false }]) {
      assert.equal((await event({ gtd: 20_000_000 * CHIP, ...closing })).data.code, 'daily_limit', `a running event keeps running and pays: ${JSON.stringify(closing)}`);
    }
    assert.equal(saved().gtd, 4_000_000 * CHIP);
    setStatus('registering');
    assert.equal((await send('/api/admin/tournaments', { id: 'gc-typed', buyin: 1000 * CHIP, entrants: 100_000, start_at: '2099-01-01T10:00:00.000Z' })).data.code, 'daily_limit', 'typed-in entrants add to the pool');
    // An entrant brings the buy-in and the fee to the pool, and a new price holds for those already counted.
    const typed = (extra) => send('/api/admin/tournaments', { id: 'gc-fee', name: 'With a fee', entrants: 1000, start_at: '2099-01-01T10:00:00.000Z', ...extra });
    assert.equal((await typed({ buyin: 1000 * CHIP, fee: 9000 * CHIP })).data.code, 'daily_limit', 'the fee is part of the pool');
    assert.equal((await typed({ buyin: 100 * CHIP, fee: 100 * CHIP, enabled: false })).status, 200);
    assert.equal(await used(), 4_000_000, 'an event that is off promises nothing');
    writeFixture(srv2.dataDir, (db) => db.prepare("UPDATE tournaments SET enabled=1, entrants=1000 WHERE id='gc-fee'").run());
    assert.equal((await typed({ buyin: 100 * CHIP, fee: 9000 * CHIP })).data.code, 'daily_limit', 'a higher price raises the pool of an event with entrants');
    assert.equal((await typed({ buyin: 100 * CHIP, fee: 0 })).status, 200);
    assert.equal(await used(), 4_000_000, 'a lower price promises nothing new');
    // Free-play formats price in whole chips.
    assert.equal((await send('/api/admin/tournaments', { preset: 'play_flip_go', gtd: 7_000_000 })).data.code, 'daily_limit');
    assert.equal((await send('/api/admin/tournaments', { preset: 'play_flip_go', gtd: 1_000_000 })).status, 200);
    assert.equal(await used(), 5_000_000);

    await srv2.post('/api/auth/register', { body: { login: 'gc_player', nick: 'GC player', password: 'secret12' } });
    const mission = (reward, extra) => send('/api/admin/missions', { id: 'gc-mission', title: 'Count me', goal: 1, reward: reward * CHIP, ...extra });
    assert.equal((await mission(1_000_000)).status, 200);
    assert.equal(await used(), 7_000_000, 'the administrator and one player can each claim it');
    assert.equal((await mission(3_000_000)).data.code, 'daily_limit');
    assert.equal((await mission(1_000_000, { active: false })).status, 200);
    assert.equal(await used(), 7_000_000);
    const player = await srv2.login('gc_player', 'secret12');
    const claim = () => srv2.post('/api/missions/gc-mission/claim', { token: player });
    writeFixture(srv2.dataDir, (db) => db.prepare("INSERT INTO player_claims (user_id, kind, period_key, progress) SELECT id, 'mission', 'mission:gc-mission:day:' || date('now'), 1 FROM users WHERE login='gc_player'").run());
    const off = await claim();
    assert.deepEqual([off.status, off.data.error], [409, 'This mission is not running.'], 'a mission that is off promises nothing, so it pays nothing');
    assert.equal((await mission(1_000_000)).status, 200);
    assert.equal(await used(), 9_000_000, 'switching it on again promises it again');
    await mission(500_000);
    const log = (await srv2.get('/api/admin/audit?action=save_mission&limit=1', { token })).data.log[0];
    assert.equal((await send(`/api/admin/audit/${log.id}/undo`)).status, 200);
    assert.equal(await used(), 10_000_000, 'undoing a cut raises the reward, so it counts');
    assert.equal((await send('/api/admin/missions', { id: 'gc-mission', reset: true })).data.code, 'daily_limit', 'so does letting everyone claim it again');
  } finally { await srv2.stop(); rmSync(srv2.dataDir, { recursive: true, force: true }); }
});

test('starting balances and welcome bonuses count once for each recent sign-up', async () => {
  const srv2 = await startServer();
  try {
    const token = await srv2.login('admin', 'admin123');
    const send = (route, body) => srv2.post(route, { token, body });
    const used = async () => (await srv2.get('/api/admin/control', { token })).data.limits.issuedTodayChips;
    const settings = async () => (await srv2.get('/api/admin/settings', { token })).data.settings;
    const undo = async () => send(`/api/admin/audit/${(await srv2.get('/api/admin/audit?action=settings&limit=1', { token })).data.log[0].id}/undo`);
    for (const login of ['su_one', 'su_two']) await srv2.post('/api/auth/register', { body: { login, nick: `Nick ${login}`, password: 'secret12' } });
    const { default_balance: start, welcome_bonus: bonus } = await settings();

    assert.equal((await send('/api/admin/settings', { welcome_bonus: bonus + 6_000_000 * CHIP, rake_percent: 1 })).data.code, 'daily_limit');
    assert.deepEqual([(await settings()).welcome_bonus, await used()], [bonus, 0], 'nothing of a refused save is kept');
    assert.equal((await send('/api/admin/settings', { welcome_bonus: bonus + 1_000_000 * CHIP })).status, 200);
    assert.equal(await used(), 2_000_000, 'two accounts opened this month');
    assert.equal((await send('/api/admin/settings', { default_balance: start + 1_000_000 * CHIP, welcome_bonus: bonus })).status, 200);
    assert.equal(await used(), 2_000_000, 'moving money from one to the other adds nothing');
    assert.equal((await send('/api/admin/settings', { default_balance: start })).status, 200);
    assert.equal(await used(), 2_000_000, 'a cut adds nothing');
    assert.equal((await undo()).status, 200);
    assert.equal(await used(), 4_000_000, 'undoing the cut is a raise');
  } finally { await srv2.stop(); rmSync(srv2.dataDir, { recursive: true, force: true }); }
});

test('a change can be undone once, unless something newer replaced it', async () => {
  const start = account();
  await credit(10);
  assert.equal((await undoLast('credit')).status, 200);
  assert.equal(account().balance, start.balance);
  assert.equal((await undoLast('credit')).status, 409, 'only once');
  const shown = (await srv.get('/api/admin/audit?action=credit&limit=1', { token: admin })).data.log[0];
  assert.equal(shown.undo, 'done');

  await act({ action: 'set', nick: 'Second name', balance: start.balance + 500 });
  await act({ action: 'credit', amount: 70, reason: 'played on' });
  const row = lastRow('set');
  assert.equal((await post(`/api/admin/audit/${row.id}/undo`)).status, 200);
  assert.deepEqual([account().nick, account().balance], [start.nick, start.balance + 70], 'what came later stays');

  await act({ action: 'set', nick: 'Third name' });
  const third = lastRow('set').id;
  await act({ action: 'set', nick: 'Fourth name' });
  assert.equal((await post(`/api/admin/audit/${third}/undo`)).status, 409);
  assert.equal(account().nick, 'Fourth name');
});

test('undoing an old ban or mute never lifts a newer one', async () => {
  await act({ action: 'mute' });
  const first = lastRow('mute').id;
  await act({ action: 'unmute' }); await act({ action: 'mute' });
  assert.equal((await post(`/api/admin/audit/${first}/undo`)).status, 409);
  await act({ action: 'mute' }); // Already muted, so this changed nothing.
  assert.equal((await undoLast('mute')).status, 400);
  assert.equal(account().chat_muted, 1);
  await act({ action: 'unmute' });
});

test('settings, bans and mutes can be undone; other actions and old sessions cannot', async () => {
  const settings = async () => (await srv.get('/api/admin/settings', { token: admin })).data.settings;
  const before = (await settings()).rake_percent;
  await post('/api/admin/settings', { rake_percent: before === 3 ? 4 : 3 });
  assert.equal((await undoLast('settings')).status, 200);
  assert.equal((await settings()).rake_percent, before);
  await act({ action: 'mute' });
  assert.equal((await undoLast('mute')).status, 200);
  assert.equal(account().chat_muted, 0);
  await act({ action: 'ban', reason: 'by mistake' });
  assert.equal((await undoLast('ban')).status, 200);
  assert.equal(account().banned, 0);
  player.token = await srv.login('cc_player', 'secret12'); // The ban signed them out.
  assert.equal((await undoLast('undo')).status, 400);
  assert.equal((await post('/api/admin/audit/99999999/undo')).status, 404);
  assert.equal((await undoLast('mute', player.token)).status, 403);
  assert.equal(needsConfirmedLogin('POST', '/api/admin/audit/7/undo', {}), true);
  assert.equal(undoPlan({ action: 'set', detail: '{"userId":1,"changes":{"is_admin":{"from":1,"to":0}}}' }), null, 'only listed fields');
  assert.equal(undoPlan({ action: 'delete_user', detail: 'user 1' }), null);
  // Rows from before undo existed do not say whether the player was already muted or banned.
  for (const old of [{ action: 'mute', detail: 'user 1' }, { action: 'unmute', detail: 'user 1' }, { action: 'ban', detail: 'user 1: spam' }, { action: 'ban', detail: 'user 1: spam (changed)' }]) {
    assert.equal(undoPlan(old), null, `${old.action} ${old.detail}`);
  }
});

const journalFixture = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'control-journal-'));
  const file = path.join(dir, JOURNAL_NAME);
  const open = (rows = 0) => {
    const db = new DatabaseSync(':memory:');
    db.exec("CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
    protectAuditLog(db);
    for (let i = 1; i <= rows; i += 1) add(db, `row ${i}`);
    return db;
  };
  const add = (db, text) => db.prepare("INSERT INTO audit_log (actor,action,detail,created_at) VALUES ('admin','credit',?,'2026-12-28 10:00:00')").run(`user 1 5: ${text}`);
  const details = (db) => db.prepare("SELECT detail FROM audit_log WHERE action='credit' ORDER BY id").all().map((row) => row.detail.replace('user 1 5: ', ''));
  return { file, open, add, details, end: () => rmSync(dir, { recursive: true, force: true }) };
};

test('rows lost by a restore are put back, also when their number was used again', async () => {
  const fx = journalFixture();
  try {
    const live = fx.open(5);
    createJournal({ db: live, file: fx.file }).start();
    const restored = fx.open(3);
    restored.prepare("INSERT INTO audit_log (actor,action,detail) VALUES ('system','restore_applied','x')").run(); // Takes number 4.
    const journal = createJournal({ db: restored, file: fx.file });
    assert.equal(journal.start({ restored: true }), 2);
    assert.deepEqual(fx.details(restored).sort(), ['row 1', 'row 2', 'row 3', 'row 4', 'row 5']);
    assert.equal((await journal.verify()).ok, true);
    const rows = withUndo(restored, restored.prepare('SELECT * FROM audit_log').all());
    assert.deepEqual(rows.filter((row) => row.undo).map((row) => row.detail.slice(-5)), ['row 1', 'row 2', 'row 3'], 'the restored database never had changes 4 and 5');
    assert.equal(createJournal({ db: restored, file: fx.file }).start(), 0, 'nothing is put back twice');
    assert.equal(statSync(fx.file).mode & 0o777, 0o600);
  } finally { fx.end(); }
});

test('an edited, removed or cut line is noticed, and a write that fails does not stop the server', async () => {
  const fx = journalFixture();
  try {
    const db = fx.open(4);
    const journal = createJournal({ db, file: fx.file, log: () => {} });
    journal.start();
    fx.add(db, 'row 5'); journal.seal();
    assert.equal(journal.status().records, 5);
    const good = readFileSync(fx.file, 'utf8');
    const lines = good.split('\n');
    for (const bad of [good.replace('row 2', 'row X'), [...lines.slice(0, 1), ...lines.slice(2)].join('\n'), `${lines.slice(0, 4).join('\n')}\n`]) {
      writeFileSync(fx.file, bad);
      assert.equal((await journal.verify()).ok, false);
    }
    writeFileSync(fx.file, good);
    appendFileSync(fx.file, '{"id":6,"at"'); // The server stopped in the middle of a line.
    const again = createJournal({ db, file: fx.file });
    again.start();
    assert.equal((await again.verify()).ok, true);
    rmSync(fx.file); fx.end();
    fx.add(db, 'row 6');
    assert.doesNotThrow(() => again.seal());
    assert.equal(again.status().writing, false);
  } finally { fx.end(); }
});

test('records written during a check raise no alarm, and an unusable file does not stop the start', async () => {
  const fx = journalFixture();
  try {
    const db = fx.open(4);
    const journal = createJournal({ db, file: fx.file });
    journal.start();
    const checking = journal.verify();
    fx.add(db, 'row 5'); journal.seal();
    assert.deepEqual((await checking).problems, []);
    let now = 0;
    const broken = createJournal({ db, file: path.join(fx.file, 'not-a-folder'), log: () => {}, now: () => now });
    assert.equal(broken.start(), 0);
    now = 61_000; broken.seal();
    assert.equal(broken.status().writing, false);
  } finally { fx.end(); }
});

test('the running server keeps the second copy and can check it', async () => {
  const { history } = (await srv.get('/api/admin/control?verify=1', { token: admin })).data;
  assert.deepEqual([history.writing, history.check.ok, history.check.problems], [true, true, []]);
  assert.equal(history.check.records, read((db) => db.prepare('SELECT COUNT(*) c FROM audit_log').get().c));
  assert.equal((await srv.get('/api/admin/control', { token: player.token })).status, 403);
});

test('going back a release and applying a restore need the password; a backup does not', () => {
  for (const name of ['rollback', 'apply-restore', 'start', 'anything']) assert.equal(needsConfirmedLogin('POST', `/api/admin/host/${name}`, {}), true, name);
  for (const name of ['backup', 'restore-test', 'cancel']) assert.equal(needsConfirmedLogin('POST', `/api/admin/host/${name}`, {}), false, name);
  assert.equal(needsConfirmedLogin('DELETE', '/api/admin/restore', {}), true);
});
