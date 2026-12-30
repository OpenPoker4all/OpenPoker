// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openFixtureDb, startServer, sleep } from './test-helpers.js';
import { CHIP_EVENT_START_GRACE_MS, isOverdueChipEvent } from './stale-empty-event.js';

const MINUTE = 60_000;

test('a Cash Chip event is overdue only when it is still waiting an hour after its start', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  const event = { status: 'registering', chip_economy: 1, start_at: new Date(now - CHIP_EVENT_START_GRACE_MS - 1).toISOString() };
  assert.equal(isOverdueChipEvent(event, now), true);
  for (const change of [{ status: 'running' }, { chip_economy: 0 }, { phase_type: 'final' }, { ruleset: 'play_flip_go' },
    { start_at: new Date(now - CHIP_EVENT_START_GRACE_MS + 1).toISOString() }, { start_at: 'soon' }]) {
    assert.equal(isOverdueChipEvent({ ...event, ...change }, now), false, JSON.stringify(change));
  }
});

test('a Cash Chip event its organizer cannot pay for returns every chip after an hour, not before', async (t) => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_TOURNEY_SCHEDULER_MS: '50' } });
  t.after(() => srv.stop());
  const post = async (route, token, body) => {
    const res = await srv.post(route, { token, body });
    assert.equal(res.status, 200, `${route} ${JSON.stringify(res.data)}`);
    return res.data;
  };
  const register = (login) => post('/api/auth/register', null, { login, nick: login, password: 'only-a-test-password' });
  const admin = await srv.login('admin', 'admin123');
  const owner = await register('overdue_org');
  const players = [await register('overdue_p1'), await register('overdue_p2')];
  const credit = (amountCents, reference) => post('/api/admin/marketplace/billing/credits', admin, { userId: owner.user.id, amountCents, reference,
    transactionId: `0x${createHash('sha256').update(reference).digest('hex')}` });
  await credit(1400, 'overdue-start');
  await post('/api/marketplace/billing/subscribe', owner.token, { role: 'organizer', idempotencyKey: 'sub' });
  for (const p of players) await post('/api/marketplace/chips/transfer', owner.token, { organizerId: owner.user.id, toUserId: p.user.id, amount: 200, key: `f${p.user.id}` });

  const db = openFixtureDb(srv.dataDir);
  t.after(() => db.close());
  const balance = (key) => db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, key)?.balance || 0;
  const wallets = () => players.map((p) => balance(`wallet:${p.user.id}`));
  const status = (id) => db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status;
  const startedAgo = (id, ms) => db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() - ms).toISOString(), id);
  const until = async (check) => { for (let i = 0; i < 100 && !check(); i++) await sleep(50); };
  const host = async (key, entrants) => {
    const event = await post('/api/tournaments/host', owner.token, { economy: 'organizer', name: key, format: 'NLH', buyin: 50, fee: 5,
      starting_stack: 1000, blind_speed: 5, late_reg: 0, max_players: 9, start_at: new Date(Date.now() + 60 * MINUTE).toISOString(), idempotencyKey: key });
    for (const p of entrants) {
      const ticket = await post('/api/marketplace/chips/tickets', p.token, { tournamentId: event.id, key: `${key}-${p.user.id}` });
      await post(`/api/marketplace/chips/tickets/${ticket.id}/redeem`, p.token, {});
    }
    return event.id;
  };
  const noCredit = () => db.prepare('UPDATE organizer_billing_accounts SET balance_cents=0 WHERE user_id=?').run(owner.user.id);

  await t.test('it waits for the organizer during the first hour, then refunds', async () => {
    const id = await host('unpaid', players);
    noCredit();
    startedAgo(id, 50 * MINUTE);
    await sleep(500);
    assert.equal(status(id), 'registering');
    assert.deepEqual(wallets(), [145, 145]);
    startedAgo(id, 61 * MINUTE);
    await until(() => status(id) !== 'registering');
    assert.equal(status(id), 'cancelled');
    assert.deepEqual(wallets(), [200, 200]);
    assert.equal(balance(`event:${id}`), 0);
    const audit = db.prepare("SELECT detail FROM audit_log WHERE action='cancel_overdue_chip_tournament'").all();
    assert.equal(audit.length, 1);
    assert.deepEqual(JSON.parse(audit[0].detail), { id, refunded: 2, reason: 'insufficient_credit' });
  });

  await t.test('one waiting player gets their chips back too', async () => {
    await credit(500, 'overdue-second');
    const id = await host('alone', [players[0]]);
    startedAgo(id, 61 * MINUTE);
    await until(() => status(id) !== 'registering');
    assert.equal(status(id), 'cancelled');
    assert.deepEqual(wallets(), [200, 200]);
  });

  await t.test('an event that can be paid for starts, even when the server was down past the hour', async () => {
    await credit(1000, 'overdue-third'); // The setup fee and the entrant fee.
    const id = await host('paid', players);
    startedAgo(id, 90 * MINUTE);
    await until(() => status(id) !== 'registering');
    assert.equal(status(id), 'running');
  });

  await t.test('a ticket nobody used yet is refunded with the event', async () => {
    await credit(1000, 'overdue-fourth');
    const id = await host('unused', []);
    const before = wallets();
    await post('/api/marketplace/chips/tickets', players[0].token, { tournamentId: id, key: 'unused-ticket' });
    assert.equal(wallets()[0], before[0] - 55);
    startedAgo(id, 61 * MINUTE);
    await until(() => status(id) !== 'registering');
    assert.equal(status(id), 'cancelled');
    assert.deepEqual(wallets(), before);
  });

  await t.test('switching Cash Chips off leaves a waiting event alone', async () => {
    await credit(1000, 'overdue-fifth');
    const id = await host('switched-off', players);
    const held = balance(`event:${id}`);
    assert.ok(held > 0);
    await srv.stop();
    startedAgo(id, 90 * MINUTE);
    const off = await startServer({ dataDir: srv.dataDir, env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'off', GGPOKER_TOURNEY_SCHEDULER_MS: '50' } });
    try {
      await sleep(1000);
      assert.equal(status(id), 'registering');
      assert.equal(balance(`event:${id}`), held);
    } finally { await off.stop(); }
  });
});
