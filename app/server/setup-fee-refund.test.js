// SPDX-License-Identifier: AGPL-3.0-only
// An organizer who cancels a tournament before it starts, or whose tournament never starts, gets the
// setup fee back as service credits, once. A free week and a started event return nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const BILLING = '/api/marketplace/billing';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const later = (ms = 3_600_000) => new Date(Date.now() + ms).toISOString();

test('the setup fee comes back once when an event is cancelled before it starts', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const signUp = async (name) => (await srv.post('/api/auth/register', { body: { login: `refund_${name}`, nick: `refund ${name}`, password: 'setup-refund-password' } })).data;
    const organizer = await signUp('paid'), trial = await signUp('trial');
    const admin = await srv.login('admin', 'admin123');
    const credited = await srv.post('/api/admin/marketplace/billing/credits', { token: admin, body: { userId: organizer.user.id, amountCents: 5000, reference: 'refund-test-funding' } });
    assert.equal(credited.status, 200, JSON.stringify(credited.data));
    const member = await srv.post(`${BILLING}/subscribe`, { token: organizer.token, body: { role: 'organizer', idempotencyKey: 'refund-membership' } });
    assert.equal(member.status, 200, JSON.stringify(member.data));
    const balance = async (user = organizer) => (await srv.get(`${BILLING}/me`, { token: user.token })).data.balance_cents;
    let n = 0;
    const create = async (user = organizer, extra = {}) => {
      const made = await srv.post('/api/tournaments/host', { token: user.token, body: { economy: 'organizer', name: 'Refund event', format: 'NLH', mode: 'STANDARD', buyin: 0, fee: 0, starting_stack: 1000, blind_speed: 1, start_at: later(), idempotencyKey: `refund-event-${++n}`, ...extra } });
      assert.equal(made.status, 200, JSON.stringify(made.data));
      return made.data.id ?? made.data.tournament.id;
    };
    const cancel = (id, user = organizer) => srv.del(`/api/tournaments/host/${id}`, { token: user.token });
    const start = await balance();

    const first = await create();
    assert.equal(await balance(), start - 500);
    assert.equal((await cancel(first, trial)).status, 404, 'nobody else can cancel it');
    assert.equal((await cancel(first)).status, 200);
    assert.equal(await balance(), start);
    await cancel(first);
    assert.equal(await balance(), start, 'cancelling again returns nothing more');

    const early = await create();
    db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(early);
    assert.equal((await cancel(early)).status, 409);
    assert.equal(await balance(), start - 500, 'a started event keeps its fee');
    db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(early);

    const empty = await create();
    assert.equal(await balance(), start - 1000);
    db.prepare("UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours') WHERE id=?").run(empty);
    for (let i = 0; i < 100 && db.prepare('SELECT status FROM tournaments WHERE id=?').get(empty)?.status === 'registering'; i++) await wait(100);
    assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(empty).status, 'cancelled');
    assert.equal(await balance(), start - 500, 'an event nobody joined never started');

    // Events without Cash Chips take their own cancellation paths.
    const plain = async () => { const id = await create(); db.prepare('UPDATE tournaments SET chip_economy=0 WHERE id=?').run(id); return id; };
    const before = await balance();
    const started = await plain();
    db.prepare("UPDATE tournaments SET status='cancelled' WHERE id=?").run(started);
    assert.equal((await srv.post(`/api/admin/tournaments/${started}/cancel`, { token: admin, body: {} })).status, 200);
    assert.equal(await balance(), before - 500, 'an event that left registration keeps its fee, also without a room');
    const waiting = await plain();
    assert.equal((await srv.post(`/api/admin/tournaments/${waiting}/cancel`, { token: admin, body: {} })).status, 200);
    assert.equal(await balance(), before - 500, 'an admin cancelling before the start returns the fee');

    const remove = (id) => srv.post('/api/admin/tournaments', { token: admin, body: { delete: true, id } });
    const deleted = await plain();
    assert.equal((await remove(deleted)).status, 200);
    assert.equal(await balance(), before - 500, 'deleting it in Admin before the start returns the fee too');
    const played = await plain();
    db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(played);
    assert.equal((await remove(played)).status, 200);
    assert.equal(await balance(), before - 1000, 'deleting a played event returns nothing');

    const half = await plain();
    db.exec("CREATE TRIGGER refuse_close BEFORE INSERT ON audit_log WHEN NEW.action IN ('delete_host_tournament','delete_tournament','archive_tournament') BEGIN SELECT RAISE(ABORT,'test'); END");
    assert.equal((await cancel(half)).status, 500);
    assert.equal((await remove(half)).status, 500);
    db.exec('DROP TRIGGER refuse_close');
    assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(half).status, 'registering');
    assert.equal(await balance(), before - 1500, 'a cancellation that could not be saved returns nothing yet');
    assert.equal((await cancel(half)).status, 200);
    assert.equal(await balance(), before - 1000);

    const stale = await plain();
    const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(stale).status;
    db.exec("CREATE TRIGGER refuse_refund BEFORE INSERT ON organizer_billing_ledger WHEN NEW.kind='setup_refund' BEGIN SELECT RAISE(ABORT,'test'); END");
    db.prepare("UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 hours') WHERE id=?").run(stale);
    await wait(1500);
    assert.equal(status(), 'registering', 'a failed refund leaves the event for the next sweep');
    db.exec('DROP TRIGGER refuse_refund');
    for (let i = 0; i < 100 && status() === 'registering'; i++) await wait(100);
    assert.equal(status(), 'cancelled');
    assert.equal(await balance(), before - 1000, 'the next sweep returns the fee');

    assert.equal((await srv.post(`${BILLING}/free-week`, { token: trial.token, body: {} })).status, 200);
    const free = await create(trial);
    assert.equal((await cancel(free, trial)).status, 200);
    assert.equal(await balance(trial), 0, 'a free week paid nothing, so nothing comes back');
  } finally { db.close(); await srv.stop(); }
});
