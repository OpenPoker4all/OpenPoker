import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sleep, startServer } from './test-helpers.js';

// End-to-end: cancelling (deleting or disabling) a tournament gives every unspent
// buy-in back exactly once, and an admin edit never rewrites a live event's
// entrant count or status.

let srv;
let admin;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dangro-refunds-'));
const BUYIN = 1000;
const FEE = 100;

before(async () => {
  srv = await startServer({ dataDir, env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  admin = await srv.login('admin', 'admin123');
});

after(async () => { await srv.stop(); });

function query(sql, ...args) {
  const db = new DatabaseSync(path.join(dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  // The live scheduler shares this disposable database; use the bounded wait
  // already applied by startServer rather than failing on its short write lock.
  db.exec('PRAGMA busy_timeout = 5000');
  try { return db.prepare(sql).all(...args); } finally { db.close(); }
}

const row = (id) => query('SELECT * FROM tournaments WHERE id=?', id)[0];
const refunds = (id) => query("SELECT user_id, amount, reference FROM transactions WHERE tournament_id=? AND kind='tourney_refund'", id);

async function upsert(body) {
  const res = await srv.post('/api/admin/tournaments', { token: admin, body });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res;
}

async function paidEvent(id, startAt = new Date(Date.now() + 3_600_000).toISOString()) {
  await upsert({ id, name: id, buyin: BUYIN, fee: FEE, gtd: 0, start_at: startAt, status: 'registering', max_players: 100, starting_stack: 10000, blind_speed: 10, late_reg: 60, entrants: 0 });
}

async function player(login, id, body) {
  const signup = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
  assert.equal(signup.status, 200, JSON.stringify(signup.data));
  const token = signup.data.token;
  const start = await srv.balance(token);
  const reg = await srv.post(`/api/tournaments/${id}/register`, { token, body });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  assert.equal(await srv.balance(token), start - BUYIN - FEE);
  return { token, start };
}

async function waitStatus(id, status) {
  for (let i = 0; i < 80; i += 1) {
    if (row(id)?.status === status) return row(id);
    await sleep(100);
  }
  return row(id);
}

test('admin delete of a registering event refunds every registrant exactly once', async () => {
  await paidEvent('refund-del');
  const a = await player('refund_del_a', 'refund-del');
  const b = await player('refund_del_b', 'refund-del');
  await upsert({ id: 'refund-del', delete: true });
  const { enabled, status, entrants } = row('refund-del');
  assert.deepEqual({ enabled, status, entrants }, { enabled: 0, status: 'cancelled', entrants: 0 }, 'archived, so its refunds stay traceable');
  assert.equal(await srv.balance(a.token), a.start);
  assert.equal(await srv.balance(b.token), b.start);
  assert.equal(refunds('refund-del').length, 2);
  assert.equal(query('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?', 'refund-del')[0].n, 0, 'no orphaned registrations');
});

test('admin disable refunds registrants; a later delete pays nothing twice', async () => {
  await paidEvent('refund-off');
  const a = await player('refund_off_a', 'refund-off');
  await upsert({ ...row('refund-off'), enabled: false });
  assert.equal(await srv.balance(a.token), a.start, 'refunded on disable');
  assert.equal(row('refund-off').entrants, 0);
  await upsert({ id: 'refund-off', delete: true });
  assert.equal(await srv.balance(a.token), a.start, 'not refunded twice');
  assert.equal(refunds('refund-off').length, 1);
});

test('the host cancelling a play-money private event refunds its registrants', async () => {
  const host = await srv.post('/api/auth/register', { body: { login: 'refund_host', nick: 'refund_host', password: 'secret12' } });
  const hostToken = host.data.token;
  const made = await srv.post('/api/tournaments/host', {
    token: hostToken,
    body: { economy: 'play_money', name: 'Home game', buyin: BUYIN, fee: FEE, start_at: new Date(Date.now() + 3_600_000).toISOString() },
  });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const id = made.data.id;
  const invite = (await srv.post(`/api/tournaments/${id}/invite`, { token: hostToken })).data.invite;
  const guest = await player('refund_guest', id, { invite });
  const del = await srv.del(`/api/tournaments/host/${encodeURIComponent(id)}`, { token: hostToken });
  assert.equal(del.status, 200, JSON.stringify(del.data));
  assert.equal(await srv.balance(guest.token), guest.start);
  assert.equal(refunds(id).length, 1);
});

test('admin delete of a running event refunds the buy-ins of the players still in it', async () => {
  await paidEvent('refund-run');
  const a = await player('refund_run_a', 'refund-run');
  const b = await player('refund_run_b', 'refund-run');
  srv.makeDue('refund-run');
  assert.equal((await waitStatus('refund-run', 'running')).status, 'running');
  await upsert({ id: 'refund-run', delete: true });
  assert.equal(await srv.balance(a.token), a.start);
  assert.equal(await srv.balance(b.token), b.start);
  assert.equal(refunds('refund-run').length, 2);
});

test('an admin edit keeps a running event running with its real entrant count', async () => {
  await paidEvent('edit-run');
  await player('edit_run_a', 'edit-run');
  await player('edit_run_b', 'edit-run');
  assert.equal(row('edit-run').entrants, 2);
  srv.makeDue('edit-run');
  const running = await waitStatus('edit-run', 'running');
  assert.equal(running.status, 'running');
  await upsert({ ...running, name: 'Renamed', status: 'registering', entrants: 0 });
  const edited = row('edit-run');
  assert.equal(edited.name, 'Renamed', 'the edit applied');
  assert.equal(edited.status, 'running', 'status kept');
  assert.equal(edited.entrants, 2, 'entrants kept');
});

test('an admin edit of a registering event keeps the live entrant count', async () => {
  await paidEvent('edit-reg');
  await player('edit_reg_a', 'edit-reg');
  await upsert({ ...row('edit-reg'), entrants: 0, late_reg: 0 });
  const edited = row('edit-reg');
  assert.equal(edited.entrants, 1);
  assert.equal(edited.late_reg, 0, 'late registration 0 is kept, not turned into 90');
});

test('an admin reopening a finished event does not carry its old entrant count into the new prize pool', async () => {
  await upsert({ id: 'reopen', name: 'reopen', buyin: BUYIN, fee: FEE, gtd: 0, start_at: new Date(Date.now() + 3_600_000).toISOString(), status: 'completed', max_players: 100, entrants: 40, enabled: false });
  query("UPDATE tournaments SET itm_closed=1,reload_pool=2000 WHERE id='reopen'");
  await upsert({ ...row('reopen'), name: 'Renamed result' });
  assert.equal(row('reopen').enabled, 0, 'editing a disabled result must not re-enable its daily recurrence');
  assert.equal(row('reopen').entrants, 40, 'a finished event keeps its result count');
  await upsert({ ...row('reopen'), status: 'registering' });
  assert.deepEqual([row('reopen').itm_closed, row('reopen').reload_pool], [0, 0]);
  assert.equal(row('reopen').entrants, 0, 'the reopened run counts only its real registrations');
});

test('recurring a completed event resets the reload pool and registration lock', async () => {
  const id = 'cycle-reset';
  await paidEvent(id);
  query("UPDATE tournaments SET status='completed',itm_closed=1,reload_pool=2000 WHERE id=?", id);
  const next = await waitStatus(id, 'registering');
  assert.deepEqual([next.status, next.itm_closed, next.reload_pool], ['registering', 0, 0]);
});

test('cancelling a reopened event refunds only the new registration', async () => {
  const id = 'new-run-refund';
  await paidEvent(id);
  const returning = await player('returning', id);
  await player('not_returning', id);
  query('DELETE FROM tourney_regs WHERE tournament_id=?', id);
  query("UPDATE tournaments SET enabled=0,status='completed' WHERE id=?", id);
  await upsert({ ...row(id), enabled: true, status: 'registering' });
  assert.equal((await srv.post('/api/tournaments/' + id + '/register', {token:returning.token})).status, 200);
  await upsert({ ...row(id), enabled: false });
  assert.deepEqual(refunds(id).map(r => r.amount), [BUYIN + FEE]);
});

test('a private registration still reading its invite cannot pay into an event the host just cancelled', async () => {
  const host = await srv.post('/api/auth/register', { body: { login: 'race_host', nick: 'race_host', password: 'secret12' } });
  const hostToken = host.data.token;
  const made = await srv.post('/api/tournaments/host', {
    token: hostToken,
    body: { economy: 'play_money', name: 'Race game', buyin: BUYIN, fee: FEE, start_at: new Date(Date.now() + 3_600_000).toISOString() },
  });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const id = made.data.id;
  const invite = (await srv.post(`/api/tournaments/${id}/invite`, { token: hostToken })).data.invite;
  const guest = await srv.post('/api/auth/register', { body: { login: 'race_guest', nick: 'race_guest', password: 'secret12' } });
  const token = guest.data.token;
  const start = await srv.balance(token);
  const body = JSON.stringify({ invite });
  const half = Math.floor(body.length / 2);
  // The guest's request is in flight (body half sent) when the host cancels.
  const reply = new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: srv.port, method: 'POST', path: `/api/tournaments/${encodeURIComponent(id)}/register`,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), authorization: `Bearer ${token}` } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, text }));
    });
    req.on('error', reject);
    req.write(body.slice(0, half));
    setTimeout(async () => {
      try {
        const del = await srv.del(`/api/tournaments/host/${encodeURIComponent(id)}`, { token: hostToken });
        assert.equal(del.status, 200, JSON.stringify(del.data));
        req.end(body.slice(half));
      } catch (err) { reject(err); }
    }, 150);
  });
  const res = await reply;
  assert.notEqual(res.status, 200, 'registration refused: ' + res.text);
  assert.equal(await srv.balance(token), start, 'no buy-in charged into a deleted event');
});
