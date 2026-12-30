// SPDX-License-Identifier: AGPL-3.0-only
// Releases and backups: the admin only leaves requests, critical ones wait, and every answer is recorded.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHostRequests, HOST_DIR, WAIT_MS } from './admin-host.js';
import { PENDING_NAME } from './admin-restore.js';
import { createReleaseHealth } from './release-health.js';
import { startServer } from './test-helpers.js';
import { age, backupTiles, healthText, lossText } from '../src/lib/adminHost.ts';

const [OLD, NEW] = ['a'.repeat(40), 'b'.repeat(40)];
const ANA = { id: 1, login: 'ana' };
const BOB = { id: 2, login: 'bob' };
const START = Date.parse('2026-12-28T12:00:00Z');
const MINUTE = 60_000;
const reason = 'players cannot join';

function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'op-host-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE audit_log (id INTEGER PRIMARY KEY, actor TEXT, action TEXT, detail TEXT)');
  let time = START;
  const file = (name) => path.join(dataDir, HOST_DIR, name);
  const open = (options) => createHostRequests({ db, dataDir, now: () => time, ...options });
  return {
    dataDir, open, host: open(),
    pass: (ms) => { time += ms; },
    report(extra = {}) {
      fs.mkdirSync(path.join(dataDir, HOST_DIR), { recursive: true });
      fs.writeFileSync(file('state.json'), JSON.stringify({ version: 1, at: new Date(time).toISOString(), running: NEW, previous: OLD, request: null, ...extra }));
    },
    sent: () => (fs.existsSync(file('request.json')) ? JSON.parse(fs.readFileSync(file('request.json'), 'utf8')) : null),
    actions: () => db.prepare('SELECT actor, action, detail FROM audit_log ORDER BY id').all(),
  };
}
const refuses = (work, status) => assert.throws(work, (err) => err.status === status);
const back = { target: OLD, current: NEW, reason };

test('nothing is asked while the helper is silent', (t) => {
  const fx = fixture(t);
  refuses(() => fx.host.askNow(ANA, 'backup_now'), 503);
  fx.report();
  fx.pass(6 * MINUTE);
  refuses(() => fx.host.askNow(ANA, 'backup_now'), 503);
  assert.equal(fx.sent(), null);
});

test('a rollback waits, then is sent once with what the administrator saw', (t) => {
  const fx = fixture(t);
  fx.report();
  refuses(() => fx.host.askLater(ANA, 'rollback', { ...back, reason: 'no' }), 400);
  refuses(() => fx.host.askLater(ANA, 'rollback', { ...back, target: NEW }), 409);
  const { id } = fx.host.askLater(ANA, 'rollback', back);
  refuses(() => fx.host.askNow(BOB, 'backup_now'), 409);
  fx.pass(WAIT_MS - 1);
  fx.host.tick();
  assert.equal(fx.sent(), null);
  fx.pass(1);
  fx.report();
  fx.host.tick();
  assert.deepEqual(fx.sent(), { id, action: 'rollback', actor: 'ana', target: OLD, current: NEW, at: new Date(START + WAIT_MS).toISOString() });
  assert.equal(fx.host.summary().waiting, null);
});

test('only another administrator can start it early, and anyone can cancel it', (t) => {
  const fx = fixture(t);
  fx.report();
  const first = fx.host.askLater(ANA, 'rollback', back);
  refuses(() => fx.host.startNow(ANA, first), 403);
  refuses(() => fx.host.startNow(BOB, { id: 'other' }), 409);
  fx.host.cancel(BOB, first);
  refuses(() => fx.host.startNow(BOB, first), 409);
  assert.equal(fx.sent(), null);
  const second = fx.host.askLater(ANA, 'rollback', back);
  fx.host.startNow(BOB, second);
  assert.equal(fx.sent().id, second.id);
  assert.deepEqual(fx.actions().map((row) => `${row.actor} ${row.action}`), ['ana host_request', 'bob host_cancelled', 'ana host_request', 'bob host_approved']);
});

test('one request at a time, and its answer is recorded once, also after a restart', (t) => {
  const fx = fixture(t);
  fx.report();
  const { id } = fx.host.askNow(ANA, 'backup_now');
  assert.equal(fx.host.summary().open.status, 'sent');
  refuses(() => fx.host.askNow(ANA, 'test_restore'), 409);
  fx.report({ request: { id, action: 'backup_now', status: 'running', message: '' } });
  fx.host.tick();
  refuses(() => fx.host.askNow(ANA, 'test_restore'), 409);
  fx.report({ request: { id, action: 'backup_now', status: 'done', message: 'Backup saved' } });
  fx.host.tick();
  fx.host.tick();
  fx.open().tick();
  const results = fx.actions().filter((row) => row.action === 'host_result');
  assert.deepEqual(results.map((row) => row.detail), [`${id} backup_now done: Backup saved`]);
  fx.host.askNow(ANA, 'test_restore');
});

test('applying a restore needs the queued file that was shown', (t) => {
  const fx = fixture(t);
  const pending = path.join(fx.dataDir, PENDING_NAME);
  fx.report();
  refuses(() => fx.host.askLater(ANA, 'apply_restore', { reason }), 409);
  fs.writeFileSync(pending, 'one');
  const { queuedAt } = fx.host.summary().pendingRestore;
  refuses(() => fx.host.askLater(ANA, 'apply_restore', { reason, queuedAt: 'earlier' }), 409);
  fx.host.askLater(ANA, 'apply_restore', { reason, queuedAt });
  fs.utimesSync(pending, 1, 1); // Another file took its place.
  fx.pass(WAIT_MS);
  fx.report();
  fx.host.tick();
  assert.equal(fx.sent(), null);
  assert.equal(fx.actions().at(-1).action, 'host_cancelled');
});

test('a helper that stopped halfway does not block restores for ever', (t) => {
  const fx = fixture(t);
  fx.report();
  fs.writeFileSync(path.join(fx.dataDir, PENDING_NAME), 'one');
  const { id } = fx.host.askLater(ANA, 'apply_restore', { reason, queuedAt: fx.host.summary().pendingRestore.queuedAt });
  fx.host.startNow(BOB, { id });
  const running = { request: { id, action: 'apply_restore', status: 'running', message: '' }, busySince: new Date(START).toISOString() };
  fx.report(running);
  assert.equal(fx.host.isRestorePromised(), true);
  fx.pass(91 * MINUTE);
  assert.equal(fx.host.isRestorePromised(), false);
});

test('while the server is busy a due request waits for it, but not for ever', (t) => {
  const fx = fixture(t);
  fx.report();
  fx.host.askLater(ANA, 'rollback', back);
  fx.report({ busySince: new Date(START).toISOString() });
  fx.pass(WAIT_MS + MINUTE);
  assert.equal(fx.host.summary().reporting, true, 'busy is not silent');
  fx.host.tick();
  assert.throws(() => fx.host.startNow(BOB, fx.host.summary().waiting), (err) => err.status === 409);
  assert.equal(fx.sent(), null);
  fx.report();
  fx.host.tick();
  assert.equal(fx.sent().action, 'rollback');
  fx.report({ request: { id: fx.sent().id, action: 'rollback', status: 'refused', message: '' } });
  fx.host.askLater(ANA, 'rollback', back);
  fx.pass(WAIT_MS + 61 * MINUTE);
  fx.host.tick();
  assert.equal(fx.host.summary().waiting, null);
  assert.match(fx.actions().at(-2).detail + fx.actions().at(-1).detail, /did not become free/);
});

test('a restart that applied the restore ends the wait for it', (t) => {
  const fx = fixture(t);
  fx.report();
  fs.writeFileSync(path.join(fx.dataDir, PENDING_NAME), 'one');
  fx.host.askLater(ANA, 'apply_restore', { reason, queuedAt: fx.host.summary().pendingRestore.queuedAt });
  assert.notEqual(fx.open().summary().waiting, null);
  assert.equal(fx.open({ restored: true }).summary().waiting, null);
});

test('a damaged report is treated as no report', (t) => {
  const fx = fixture(t);
  fx.report();
  for (const text of ['{', '[]', 'null', '{"version":2}']) {
    fs.writeFileSync(path.join(fx.dataDir, HOST_DIR, 'state.json'), text);
    assert.equal(fx.host.summary().reporting, false, text);
  }
});

test('a busy database delays the release counts instead of stopping the server', (t) => {
  const db = new DatabaseSync(':memory:');
  const health = createReleaseHealth({ db, commit: 'a'.repeat(40) });
  const log = t.mock.method(console, 'error', () => {});
  health.count(200);
  db.exec("CREATE TRIGGER busy BEFORE UPDATE ON release_health BEGIN SELECT RAISE(ABORT,'database is locked'); END");
  health.save();
  assert.equal(log.mock.callCount(), 1);
  db.exec('DROP TRIGGER busy');
  health.count(500);
  health.save();
  assert.deepEqual([health.list()[0].requests, health.list()[0].errors], [2, 1]);
});

test('failed requests are counted for the release that answered them', () => {
  const db = new DatabaseSync(':memory:');
  const first = createReleaseHealth({ db, commit: OLD });
  for (const status of [200, 404, 500, 503]) first.count(status);
  first.save();
  first.save();
  const second = createReleaseHealth({ db, commit: NEW });
  second.count(200);
  second.save();
  createReleaseHealth({ db, commit: NEW });
  createReleaseHealth({ db, commit: null }).save();
  assert.deepEqual(second.list().map((row) => [row.sha, row.requests, row.errors, row.starts]).sort(), [[OLD, 4, 2, 1], [NEW, 1, 0, 2]]);
  assert.match(healthText(second.list(), OLD), /^2 of 4 requests failed \(50%\), started 1×$/);
  assert.equal(healthText([], OLD), 'no figures');
});

test('the backup tiles say what is old, missing or failed', () => {
  const at = (hours) => new Date(START - hours * 60 * MINUTE).toISOString();
  const copy = (hours) => [{ name: 'x', size: 80 * 1024 ** 2, at: at(hours) }];
  const state = (extra) => ({ backups: { hourly: copy(1), daily: copy(8) }, offsite: { at: at(7), newest: 'backup-20261228-041500.db.cms', count: 30, bytes: 1 }, restoreTests: [{ at: at(48), kind: 'start', ok: true, message: 'fine' }, { at: at(48), kind: 'copy', ok: true, message: 'fine' }], ...extra });
  assert.deepEqual(backupTiles(state(), START).map((tile) => tile.ok), [true, true, true, true, true]);
  assert.deepEqual(backupTiles(null, START).map((tile) => tile.ok), [false, false, false, false, false]);
  const old = state({ backups: { hourly: copy(4), daily: copy(27) }, offsite: null, restoreTests: [{ at: at(1), kind: 'start', ok: false, message: 'broken' }] });
  assert.deepEqual(backupTiles(old, START).map((tile) => tile.ok), [false, false, false, false, false]);
  const stale = backupTiles(state({ offsite: { at: at(1), newest: 'backup-20261201-041500.db.cms', count: 30, bytes: 1 } }), START);
  assert.equal(stale[2].ok, false, 'fetching nothing new is not a good copy');
  const unreadable = backupTiles(state({ restoreTests: [{ at: at(1), kind: 'copy', ok: false, message: 'cut off' }, { at: at(2), kind: 'start', ok: true, message: 'fine' }] }), START);
  assert.deepEqual(unreadable.map((tile) => tile.ok), [true, true, true, true, false]);
  assert.equal(age(null), 'never');
  assert.match(lossText({ accounts: 2, hands: 0, transactions: 5, supportRequests: 0 }), /removes 2 new accounts, 5 balance changes made since/);
});

let srv, admin, player;
before(async () => {
  srv = await startServer();
  admin = await srv.login('admin', 'admin123');
  player = (await srv.post('/api/auth/register', { body: { login: 'host_player', nick: 'Host player', password: 'secret12' } })).data.token;
});
after(async () => { await srv.stop(); });

test('only administrators reach the host pages', async () => {
  for (const token of [null, player]) {
    const expected = token ? 403 : 401;
    assert.equal((await srv.get('/api/admin/host', { token })).status, expected);
    for (const name of ['backup', 'rollback', 'start', 'cancel']) assert.equal((await srv.post(`/api/admin/host/${name}`, { token, body: {} })).status, expected, name);
  }
  assert.equal((await srv.post('/api/admin/host/anything', { token: admin, body: {} })).status, 404);
  assert.equal((await srv.post('/api/admin/host/constructor', { token: admin, body: {} })).status, 404);
  const { data } = await srv.get('/api/admin/host', { token: admin });
  assert.deepEqual([data.reporting, data.state, data.waiting, data.pendingRestore], [false, null, null, null]);
});

test('the queued file cannot be replaced once its restore was asked for', async () => {
  const { snapshot } = (await srv.post('/api/admin/backups', { token: admin })).data;
  const queue = () => srv.post(`/api/admin/backups/${snapshot.id}/restore`, { token: admin, body: { confirm: 'RESTORE' } });
  const post = (name, body) => srv.post(`/api/admin/host/${name}`, { token: admin, body });
  assert.equal((await queue()).status, 200);
  fs.mkdirSync(path.join(srv.dataDir, HOST_DIR), { recursive: true });
  fs.writeFileSync(path.join(srv.dataDir, HOST_DIR, 'state.json'), JSON.stringify({ version: 1, at: new Date().toISOString(), running: NEW, previous: OLD, request: null }));
  const { queuedAt } = (await srv.get('/api/admin/host', { token: admin })).data.pendingRestore;
  const asked = await post('apply-restore', { queuedAt, reason });
  assert.equal(asked.status, 200, JSON.stringify(asked.data));
  assert.equal((await queue()).status, 409);
  const upload = await fetch(`${srv.base}/api/admin/restore`, { method: 'POST', headers: { authorization: `Bearer ${admin}`, 'x-confirm': 'RESTORE' }, body: fs.readFileSync(path.join(srv.dataDir, 'backups', snapshot.id)) });
  assert.equal(upload.status, 409);
  assert.equal((await post('start', { id: asked.data.id })).status, 403);
  assert.equal((await post('cancel', { id: asked.data.id })).status, 200);
  assert.equal((await queue()).status, 200);
  fs.rmSync(path.join(srv.dataDir, PENDING_NAME));
  fs.rmSync(path.join(srv.dataDir, HOST_DIR), { recursive: true });
});

test('a restore shows what it would remove, and can be taken back', async () => {
  const { snapshot } = (await srv.post('/api/admin/backups', { token: admin })).data;
  assert.equal((await srv.post('/api/auth/register', { body: { login: 'host_later', nick: 'Host later', password: 'secret12' } })).status, 200);
  const preview = await srv.get(`/api/admin/backups/${snapshot.id}/preview`, { token: admin });
  assert.equal(preview.status, 200, JSON.stringify(preview.data));
  assert.equal(preview.data.accounts, 1);
  assert.equal((await srv.get(`/api/admin/backups/${snapshot.id}/preview`, { token: player })).status, 403);
  assert.equal((await srv.get('/api/admin/host/restore-preview', { token: admin })).status, 409);
  const remove = () => fetch(`${srv.base}/api/admin/restore`, { method: 'DELETE', headers: { authorization: `Bearer ${admin}` } });
  assert.equal((await remove()).status, 409);
  assert.equal((await srv.post(`/api/admin/backups/${snapshot.id}/restore`, { token: admin, body: { confirm: 'RESTORE' } })).status, 200);
  assert.equal((await srv.get('/api/admin/host/restore-preview', { token: admin })).data.accounts, 1);
  assert.equal((await remove()).status, 200);
  assert.equal((await srv.get('/api/admin/host', { token: admin })).data.pendingRestore, null);
  assert.deepEqual(fs.readdirSync(srv.dataDir).filter((name) => name.startsWith(PENDING_NAME)), [], 'the preview leaves no files beside it');
});
