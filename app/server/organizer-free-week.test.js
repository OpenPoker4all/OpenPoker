// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createOrganizerBilling, ORGANIZER_FREE_WEEK, ORGANIZER_TARIFFS } from './organizer-billing.js';

const HOUR = 3600000;
const DAY = 24 * HOUR;

function fixture({ users = 3, start = '2026-12-19T12:00:00Z' } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY,banned INTEGER DEFAULT 0,deleted_at TEXT,is_admin INTEGER DEFAULT 0); CREATE TABLE audit_log(actor TEXT,action TEXT,detail TEXT)');
  const insert = db.prepare('INSERT INTO users(id,is_admin) VALUES (?,?)');
  for (let id = 1; id <= users; id += 1) insert.run(id, id === 1 ? 1 : 0);
  let time = Date.parse(start);
  const memberships = [];
  const billing = createOrganizerBilling({ db, now: () => time, mode: 'enforce', onOrganizerMembership: (grant) => memberships.push(grant) });
  return { db, billing, memberships, advance: (ms) => { time += ms; } };
}
const balance = (f, id = 2) => f.billing.account(id).balance_cents;

test('the offer is 7 days for the first 500 organizers', () => {
  assert.deepEqual({ ...ORGANIZER_FREE_WEEK }, { days: 7, limit: 500 });
  assert.ok(Object.isFrozen(ORGANIZER_FREE_WEEK));
});

test('a new organizer starts the free week with no payment and an active membership for 7 days', () => {
  const f = fixture();
  assert.deepEqual(f.billing.account(2).organizer_free_week, { days: 7, limit: 500, remaining: 500, available: true, used: false, active: false, started_at: null, expires_at: null });
  const week = f.billing.startFreeWeek({ userId: 2 });
  assert.equal(week.active, true);
  assert.equal(week.expires_at, '2026-12-26T12:00:00.000Z');
  assert.equal(week.remaining, 499);
  const account = f.billing.account(2);
  assert.deepEqual(account.memberships.organizer, { active: true, expires_at: '2026-12-26T12:00:00.000Z' });
  assert.equal(account.balance_cents, 0, 'nothing is charged');
  assert.equal(f.billing.history(2).length, 0, 'no ledger entry for a free week');
  f.advance(7 * DAY);
  assert.equal(f.billing.account(2).memberships.organizer.active, false, 'the free week ends after 7 days');
  assert.equal(f.billing.account(2).organizer_free_week.active, false);
});

test('the free week sets up the club but never grants the paid membership Cash Chips', () => {
  const f = fixture();
  f.billing.startFreeWeek({ userId: 2 });
  assert.equal(f.memberships.length, 1);
  assert.equal(f.memberships[0].organizerId, 2);
  assert.equal(f.memberships[0].freeWeek, true, 'the hook is told this is a free week');
  const index = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(index, /if \(chipEconomyEnabled && !grant\.freeWeek\) organizerChips\.grantMembership\(grant\);/);
});

test('every plugin fee is free during the week: table, tournament and Spin & Go setup, cash hours, edits, reschedules and entrants', () => {
  const f = fixture();
  f.billing.startFreeWeek({ userId: 2 });
  let created = 0;
  for (const kind of ['cash', 'spin', 'tournament']) {
    f.billing.setup({ userId: 2, kind, resourceId: `${kind}-1`, idempotencyKey: `setup-${kind}`, create: () => ({ id: `${kind}-${++created}` }) });
  }
  f.billing.startCash({ userId: 2, tableId: 'cash-1', idempotencyKey: 'start-1' });
  f.billing.reschedule({ userId: 2, kind: 'tournament', resourceId: 'tournament-3', idempotencyKey: 'move-1', startAt: '2026-12-21T18:00:00Z', change: () => ({ id: 'tournament-3' }) });
  f.billing.editCashTable({ userId: 2, oldTableId: 'cash-1', idempotencyKey: 'edit-1', payload: 'p', edit: () => ({ id: 'cash-1b' }) });
  assert.equal(f.billing.chargeTournamentEntrants({ userId: 2, tournamentId: 'tournament-3', entrants: 40 }).charged, true);
  assert.equal(balance(f), 0, 'no service credits were needed');
  const entries = f.billing.history(2);
  assert.ok(entries.length >= 6);
  for (const entry of entries) {
    assert.equal(entry.amount_cents, 0, `${entry.kind} is free`);
    const metadata = typeof entry.metadata === 'string' ? JSON.parse(entry.metadata) : entry.metadata;
    assert.equal(metadata.free_week, true);
    assert.ok(metadata.waived_cents > 0, `${entry.kind} records what was waived`);
  }
});

test('a cash table keeps dealing through the week without credits, and free hours do not count as paid hours', () => {
  const f = fixture();
  f.billing.startFreeWeek({ userId: 2 });
  assert.equal(f.billing.canStartCashOnFirstDeal({ userId: 2, tableId: 'cash-9' }), true);
  assert.equal(f.billing.startCashOnFirstDeal({ userId: 2, tableId: 'cash-9' }).ok, true);
  for (let hour = 0; hour < 5; hour += 1) { f.advance(HOUR); assert.equal(f.billing.canDeal('cash-9'), true, `hour ${hour + 2} deals`); }
  assert.equal(f.billing.account(2).cash_usage.paid_hours, 0);
  assert.equal(balance(f), 0);
});

test('after the week, fees are charged again and an organizer without credits must subscribe', () => {
  const f = fixture();
  f.billing.startFreeWeek({ userId: 2 });
  f.advance(7 * DAY + 1);
  assert.throws(() => f.billing.setup({ userId: 2, kind: 'cash', resourceId: 'late', idempotencyKey: 'late-1', create: () => ({ id: 'late' }) }), (error) => error.code === 'membership_required');
  f.billing.credit({ userId: 2, amountCents: 2000, reference: 'top-up-1', actor: 1 });
  f.billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'paid-1' });
  f.billing.setup({ userId: 2, kind: 'cash', resourceId: 'paid', idempotencyKey: 'paid-setup', create: () => ({ id: 'paid' }) });
  assert.equal(balance(f), 2000 - ORGANIZER_TARIFFS.membership - ORGANIZER_TARIFFS.cash_setup);
});

test('subscribing during the free week starts the paid month when the week ends and keeps the first-purchase welcome coupon', () => {
  const f = fixture();
  f.billing.startFreeWeek({ userId: 2 });
  f.advance(2 * DAY);
  f.billing.credit({ userId: 2, amountCents: 900, reference: 'top-up-2', actor: 1 });
  const paid = f.billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'during-week' });
  assert.equal(paid.expires_at, '2027-01-26T12:00:00.000Z');
  assert.equal(f.billing.welcome(2).some((coupon) => coupon.role === 'organizer'), true);
});

test('an organizer who already pays also gets the free week, without changing the paid month', () => {
  const f = fixture();
  f.billing.credit({ userId: 2, amountCents: 900 + ORGANIZER_TARIFFS.tournament_setup, reference: 'top-up-3', actor: 1 });
  const paid = f.billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'paid-first' });
  f.billing.startFreeWeek({ userId: 2 });
  assert.equal(f.billing.account(2).memberships.organizer.expires_at, paid.expires_at);
  f.billing.setup({ userId: 2, kind: 'tournament', resourceId: 't', idempotencyKey: 'free-setup', create: () => ({ id: 't' }) });
  assert.equal(balance(f), ORGANIZER_TARIFFS.tournament_setup, 'the setup fee was waived');
});

test('a paid month that ends during the free week runs on until the week ends', () => {
  const f = fixture();
  f.billing.credit({ userId: 2, amountCents: 900 + ORGANIZER_TARIFFS.tournament_setup, reference: 'top-up-4', actor: 1 });
  const paid = f.billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'paid-ends-soon' });
  f.billing.setAutoRenew({ userId: 2, enabled: true, priceCents: 900 });
  f.advance(Date.parse(paid.expires_at) - Date.parse('2026-12-19T12:00:00Z') - 2 * DAY);
  const week = f.billing.startFreeWeek({ userId: 2 });
  assert.equal(f.billing.account(2).memberships.organizer.expires_at, week.expires_at, 'access lasts the whole free week');
  assert.equal(f.db.prepare('SELECT due_at FROM organizer_auto_renewals WHERE user_id=2').get()?.due_at, week.expires_at, 'renewal waits for the week to end');
  f.advance(4 * DAY);
  f.billing.setup({ userId: 2, kind: 'tournament', resourceId: 't-after-paid-month', idempotencyKey: 'after-paid-month', create: () => ({ id: 't-after-paid-month' }) });
  assert.equal(balance(f), ORGANIZER_TARIFFS.tournament_setup, 'still free after the paid month would have ended');
  f.advance(4 * DAY);
  assert.equal(f.billing.account(2).organizer_free_week.active, false);
});

test('a free week does not revive a renewal whose paid month lapsed more than a day ago', () => {
  const f = fixture();
  f.billing.credit({ userId: 2, amountCents: 1800, reference: 'top-up-lapsed', actor: 1 });
  const paid = f.billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'paid-lapsed' });
  f.billing.setAutoRenew({ userId: 2, enabled: true, priceCents: 900 });
  // The renewal worker did not run while the month ended, so the plan is still stored.
  f.advance(Date.parse(paid.expires_at) - Date.parse('2026-12-19T12:00:00Z') + 25 * HOUR);
  f.billing.startFreeWeek({ userId: 2 });
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM organizer_auto_renewals WHERE user_id=2').get().n, 0, 'the lapsed consent is cancelled, not moved');
  assert.equal(JSON.parse(f.db.prepare("SELECT detail FROM audit_log WHERE action='organizer_auto_renew' ORDER BY rowid DESC LIMIT 1").get().detail).reason, 'authorization_expired');
  f.advance(7 * DAY + HOUR);
  f.billing.renewDue();
  assert.equal(balance(f), 900, 'nothing is debited when the free week ends');
  assert.equal(f.billing.account(2).memberships.organizer.active, false);
});

test('a renewal still inside its day of grace waits for the free week to end', () => {
  const f = fixture();
  f.billing.credit({ userId: 2, amountCents: 1800, reference: 'top-up-grace', actor: 1 });
  const paid = f.billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'paid-grace' });
  f.billing.setAutoRenew({ userId: 2, enabled: true, priceCents: 900 });
  f.advance(Date.parse(paid.expires_at) - Date.parse('2026-12-19T12:00:00Z') + 2 * HOUR);
  const week = f.billing.startFreeWeek({ userId: 2 });
  assert.equal(f.db.prepare('SELECT due_at FROM organizer_auto_renewals WHERE user_id=2').get()?.due_at, week.expires_at, 'renewal waits for the week to end');
  f.advance(7 * DAY + HOUR);
  f.billing.renewDue();
  assert.equal(balance(f), 0, 'the month the organizer agreed to is charged once the week ends');
  assert.equal(f.billing.account(2).memberships.organizer.active, true);
});

test('an action confirmed as free is refused, not charged, once the week has ended', () => {
  const f = fixture();
  f.billing.credit({ userId: 2, amountCents: 5000, reference: 'top-up-free-only', actor: 1 });
  f.billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'paid-free-only' });
  f.billing.startFreeWeek({ userId: 2 });
  let made = 0;
  const create = () => ({ id: `made-${++made}` });
  f.billing.setup({ userId: 2, kind: 'cash', resourceId: 'cash-in-week', idempotencyKey: 'in-week', freeWeekOnly: true, create });
  assert.equal(balance(f), 5000 - ORGANIZER_TARIFFS.membership, 'during the week a free-only action is waived');
  f.advance(7 * DAY + 1);
  const before = { balance: balance(f), entries: f.billing.history(2).length, made };
  const ended = (error) => error.status === 409 && error.code === 'free_week_ended';
  assert.throws(() => f.billing.setup({ userId: 2, kind: 'tournament', resourceId: 't-late', idempotencyKey: 'late-setup', freeWeekOnly: true, create }), ended);
  assert.throws(() => f.billing.startCash({ userId: 2, tableId: 'cash-in-week', idempotencyKey: 'late-start', freeWeekOnly: true }), ended);
  assert.throws(() => f.billing.reschedule({ userId: 2, kind: 'tournament', resourceId: 't-late', idempotencyKey: 'late-move', startAt: '2026-12-30T18:00:00Z', freeWeekOnly: true, change: create }), ended);
  assert.throws(() => f.billing.editCashTable({ userId: 2, oldTableId: 'cash-in-week', idempotencyKey: 'late-edit', payload: 'p', freeWeekOnly: true, edit: create }), ended);
  assert.deepEqual({ balance: balance(f), entries: f.billing.history(2).length, made }, before, 'nothing was charged, recorded or created');
  f.billing.setup({ userId: 2, kind: 'tournament', resourceId: 't-late', idempotencyKey: 'late-setup', create });
  assert.equal(balance(f), before.balance - ORGANIZER_TARIFFS.tournament_setup, 'the same request goes through once the fee is confirmed');
  f.billing.startCash({ userId: 2, tableId: 'cash-in-week', idempotencyKey: 'late-start' });
  assert.doesNotThrow(() => f.billing.startCash({ userId: 2, tableId: 'cash-in-week', idempotencyKey: 'resume', freeWeekOnly: true }), 'resuming inside a paid hour costs nothing, so it is never refused');
});

test('one free week per account, and none once 500 have been claimed', () => {
  const f = fixture({ users: 503 });
  f.billing.startFreeWeek({ userId: 2 });
  assert.throws(() => f.billing.startFreeWeek({ userId: 2 }), (error) => error.code === 'free_week_used' && error.status === 409);
  for (let id = 3; id <= 501; id += 1) f.billing.startFreeWeek({ userId: id });
  assert.equal(f.billing.account(502).organizer_free_week.remaining, 0);
  assert.equal(f.billing.account(502).organizer_free_week.available, false);
  assert.throws(() => f.billing.startFreeWeek({ userId: 502 }), (error) => error.code === 'free_week_sold_out' && error.status === 409);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM organizer_free_weeks').get().n, 500);
});

test('claimed free weeks cannot be edited or deleted to make room for more', () => {
  const f = fixture();
  f.billing.startFreeWeek({ userId: 2 });
  assert.throws(() => f.db.prepare("UPDATE organizer_free_weeks SET expires_at='2030-01-01T00:00:00.000Z'").run(), /immutable free week/);
  assert.throws(() => f.db.prepare('DELETE FROM organizer_free_weeks').run(), /immutable free week/);
});

test('banned accounts cannot start a free week, and it is unavailable when billing is off', () => {
  const f = fixture();
  f.db.prepare('UPDATE users SET banned=1 WHERE id=3').run();
  assert.throws(() => f.billing.startFreeWeek({ userId: 3 }), (error) => error.code === 'user_inactive');
  const off = createOrganizerBilling({ db: new DatabaseSync(':memory:'), mode: 'off' });
  assert.throws(() => off.startFreeWeek({ userId: 2 }), (error) => error.code === 'billing_disabled');
});

test('the route refuses guests and starts the week for a signed-in player', () => {
  const routes = fs.readFileSync(new URL('./organizer-billing-routes.js', import.meta.url), 'utf8');
  const route = routes.slice(routes.indexOf("p === '/api/marketplace/billing/free-week'"));
  assert.ok(route.length > 0 && routes.includes("p === '/api/marketplace/billing/free-week'"));
  assert.match(route.slice(0, 400), /guestLogin\.test\(user\.login\)/);
  assert.match(route.slice(0, 400), /billing\.startFreeWeek\(\{ userId: user\.id \}\)/);
});

test('a resume confirmed as free is refused, not charged, once its paid hour has ended', () => {
  const f = fixture();
  f.billing.credit({ userId: 2, amountCents: 5000, reference: 'top-up-resume', actor: 1 });
  f.billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'paid-resume' });
  f.billing.setup({ userId: 2, kind: 'cash', resourceId: 'cash-resume', idempotencyKey: 'make-resume', create: () => ({ id: 'cash-resume' }) });
  f.billing.startCash({ userId: 2, tableId: 'cash-resume', idempotencyKey: 'first-hour' });
  f.billing.stopCash({ userId: 2, tableId: 'cash-resume' });
  f.advance(HOUR + 1);
  const before = { balance: balance(f), entries: f.billing.history(2).length };
  assert.throws(() => f.billing.startCash({ userId: 2, tableId: 'cash-resume', idempotencyKey: 'late-resume', freeWeekOnly: true }),
    (error) => error.status === 409 && error.code === 'free_week_ended' && !/free week/i.test(error.message),
    'refused, and the message names no free week: this organizer never had one');
  assert.deepEqual({ balance: balance(f), entries: f.billing.history(2).length }, before, 'nothing was charged or recorded');
  f.billing.startCash({ userId: 2, tableId: 'cash-resume', idempotencyKey: 'late-resume' });
  assert.ok(balance(f) < before.balance, 'the same request is charged once the hour price is confirmed');
});

test('the free week also gives Creator membership and 3D Card Squeeze for the same 7 days', () => {
  const f = fixture();
  assert.equal(f.billing.squeeze3dAccount(2).entitlement.active, false);
  const week = f.billing.startFreeWeek({ userId: 2 });
  assert.deepEqual(f.billing.account(2).memberships.contributor, { active: true, expires_at: week.expires_at });
  assert.deepEqual(f.billing.squeeze3dAccount(2).entitlement, { active: true, plan: 'free_week', expires_at: week.expires_at });
  assert.equal(f.memberships.length, 1, 'the club is set up once');
  assert.equal(balance(f), 0);
  f.advance(7 * DAY);
  assert.equal(f.billing.account(2).memberships.contributor.active, false);
  assert.deepEqual(f.billing.squeeze3dAccount(2).entitlement, { active: false, plan: null, expires_at: null });
});

test('buying Creator membership or 3D Card Squeeze during the free week adds a full paid month after it', () => {
  const f = fixture();
  f.billing.credit({ userId: 2, amountCents: 1000, reference: 'top-up-creator', actor: 1 });
  f.billing.startFreeWeek({ userId: 2 });
  f.advance(2 * DAY);
  assert.equal(f.billing.subscribe({ userId: 2, role: 'contributor', idempotencyKey: 'creator-1' }).expires_at, '2027-01-26T12:00:00.000Z');
  assert.equal(f.billing.welcome(2).some((coupon) => coupon.role === 'contributor'), true, 'the first purchase still earns its welcome coupon');
  assert.equal(f.billing.purchaseSqueeze3d({ userId: 2, plan: 'monthly', idempotencyKey: 'squeeze-1' }).entitlement.expires_at, '2027-01-26T12:00:00.000Z');
  assert.equal(f.billing.squeeze3dAccount(2).entitlement.plan, 'monthly');
  assert.equal(balance(f), 0);
});

test('the free week never shortens Creator membership or 3D Card Squeeze already paid for', () => {
  const f = fixture();
  f.billing.credit({ userId: 2, amountCents: 1900, reference: 'top-up-owned', actor: 1 });
  const creator = f.billing.subscribe({ userId: 2, role: 'contributor', idempotencyKey: 'creator-2' });
  f.billing.purchaseSqueeze3d({ userId: 2, plan: 'lifetime', idempotencyKey: 'squeeze-2' });
  f.billing.startFreeWeek({ userId: 2 });
  assert.equal(f.billing.account(2).memberships.contributor.expires_at, creator.expires_at);
  assert.deepEqual(f.billing.squeeze3dAccount(2).entitlement, { active: true, plan: 'lifetime', expires_at: null });
});
