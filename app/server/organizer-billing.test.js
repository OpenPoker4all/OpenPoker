// SPDX-License-Identifier: AGPL-3.0-only
import { createOrganizerBillingRoutes } from './organizer-billing-routes.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createOrganizerBilling, ORGANIZER_TARIFFS, serviceOnlyCents } from './organizer-billing.js';

const HOUR = 3600000;
function fixture(start = '2026-01-31T12:00:00Z') {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,banned INTEGER DEFAULT 0,deleted_at TEXT,is_admin INTEGER DEFAULT 0); CREATE TABLE audit_log(actor TEXT,action TEXT,detail TEXT); INSERT INTO users VALUES (1,0,NULL,1),(2,0,NULL,0),(3,0,NULL,0)`);
  let time = Date.parse(start);
  return { db, now: () => time, advance: (ms) => { time += ms; }, set: (value) => { time = Date.parse(value); } };
}
const fund = (billing, amount, reference = crypto.randomUUID(), userId = 2) => billing.credit({ userId, amountCents: amount, reference, actor: 1 });
const grantOrganizer = (f, expires = '2027-01-01T00:00:00.000Z', userId = 2) => f.db.prepare('INSERT INTO organizer_billing_memberships VALUES (?,?,1,?)').run(userId, 'organizer', expires);

test('off mode creates directly without billing operations or replay state', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'off' });
  let creates = 0;
  assert.deepEqual(billing.setup({ userId: 2, kind: 'cash', resourceId: 'off-table', idempotencyKey: 'off-1', payload: 'off-payload', create: () => ({ id: `off-${++creates}` }) }), { id: 'off-1' });
  assert.equal(creates, 1); assert.equal(billing.account(2).balance_cents, 0); assert.equal(billing.history(2).length, 0); assert.equal(billing.replay(2, 'off-1', 'off-payload'), null);
});

test('$9 membership uses a calendar month, replays exactly, and roles cannot share a key', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 2700, 'membership-funds');
  const first = billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'member-1' });
  assert.equal(first.expires_at, '2026-02-28T12:00:00.000Z'); assert.deepEqual(billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'member-1' }), first);
  assert.throws(() => billing.subscribe({ userId: 2, role: 'contributor', idempotencyKey: 'member-1' }), (error) => error.code === 'idempotency_conflict');
  f.set('2026-02-20T12:00:00Z');
  assert.equal(billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'member-2' }).expires_at, '2026-03-28T12:00:00.000Z');
  assert.equal(billing.account(2).balance_cents, 900);
});

test('duplicate provider receipts are idempotent only for identical funding details', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  assert.equal(fund(billing, 1500, 'provider-receipt-1').balance_cents, 1500); assert.equal(fund(billing, 1500, 'provider-receipt-1').balance_cents, 1500);
  assert.throws(() => fund(billing, 1600, 'provider-receipt-1'), (error) => error.code === 'reference_conflict');
  assert.throws(() => fund(billing, 1500, 'provider-receipt-1', 3), (error) => error.code === 'reference_conflict');
  assert.equal(billing.history(2).filter((entry) => entry.kind === 'credit_topup').length, 1);
});

test('enforced setup rolls back money and state on create failure and rejects cross-kind replay', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 3000, 'setup-funds'); grantOrganizer(f);
  assert.throws(() => billing.setup({ userId: 2, kind: 'cash', resourceId: 'cash-fail', idempotencyKey: 'setup-1', payload: 'cash-payload', create: () => { throw new Error('create failed'); } }), /create failed/);
  assert.equal(billing.account(2).balance_cents, 3000); assert.equal(billing.history(2).some((entry) => entry.reference === 'setup:2:setup-1'), false);
  const created = billing.setup({ userId: 2, kind: 'cash', resourceId: 'cash-ok', idempotencyKey: 'setup-1', payload: 'cash-payload', create: () => ({ id: 'cash-ok' }) });
  assert.deepEqual(billing.replay(2, 'setup-1', 'cash-payload'), created);
  assert.throws(() => billing.replay(2, 'setup-1', 'other-payload'), (error) => error.code === 'idempotency_conflict');
  assert.throws(() => billing.setup({ userId: 2, kind: 'spin', resourceId: 'spin-no', idempotencyKey: 'setup-1', payload: 'cash-payload', create: () => ({ id: 'spin-no' }) }), (error) => error.code === 'idempotency_conflict');
  assert.equal(billing.account(2).balance_cents, 2000);
});

test('cash charges $5 for the first hour and once at each reached boundary', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 1500, 'cash-funds'); grantOrganizer(f);
  const first = billing.startCash({ userId: 2, tableId: 'cash-1', idempotencyKey: 'cash-start-1' });
  assert.equal(first.active, 1); assert.equal(billing.account(2).balance_cents, 1000); assert.equal(billing.startCash({ userId: 2, tableId: 'cash-1', idempotencyKey: 'cash-start-1' }).paid_until, first.paid_until);
  f.advance(HOUR); assert.equal(billing.canDeal('cash-1'), true); assert.equal(billing.account(2).balance_cents, 500); assert.equal(billing.canDeal('cash-1'), true); billing.tickCash();
  assert.equal(billing.account(2).balance_cents, 500); assert.equal(billing.history(2).filter((entry) => entry.kind === 'cash_hour').length, 2);
});

test('stop and resume within paid time is free, then insufficient credit pauses at boundary', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 500, 'resume-funds'); grantOrganizer(f);
  const first = billing.startCash({ userId: 2, tableId: 'cash-2', idempotencyKey: 'resume-start-1' }); assert.equal(billing.stopCash({ userId: 2, tableId: 'cash-2' }).active, 0);
  f.advance(HOUR / 2); const resumed = billing.startCash({ userId: 2, tableId: 'cash-2', idempotencyKey: 'resume-start-2' });
  assert.equal(resumed.active, 1); assert.equal(resumed.paid_until, first.paid_until); assert.equal(billing.account(2).balance_cents, 0);
  f.advance(HOUR / 2); assert.equal(billing.canDeal('cash-2'), false); assert.equal(billing.cashSession(2, 'cash-2').active, 0); assert.equal(billing.history(2).filter((entry) => entry.kind === 'cash_hour').length, 1);
});

test('expired organizer membership pauses an active cash session without another debit', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 1000, 'expiry-funds'); grantOrganizer(f, new Date(f.now() + HOUR / 2).toISOString()); billing.startCash({ userId: 2, tableId: 'cash-expiry', idempotencyKey: 'expiry-start' });
  f.advance(HOUR / 2); assert.equal(billing.canDeal('cash-expiry'), false); assert.equal(billing.cashSession(2, 'cash-expiry').active, 0); assert.equal(billing.account(2).balance_cents, 500);
});

test('ledger insertion failure rolls back canDeal boundary debit and session extension', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 1500, 'trigger-funds'); grantOrganizer(f); const started = billing.startCash({ userId: 2, tableId: 'cash-trigger', idempotencyKey: 'trigger-start' });
  f.db.exec(`CREATE TRIGGER fail_boundary_ledger BEFORE INSERT ON organizer_billing_ledger WHEN NEW.reference LIKE 'cash-boundary:%' BEGIN SELECT RAISE(ABORT,'injected ledger failure'); END`);
  f.advance(HOUR); assert.throws(() => billing.canDeal('cash-trigger'), /injected ledger failure/);
  assert.equal(billing.account(2).balance_cents, 1000); assert.equal(billing.cashSession(2, 'cash-trigger').paid_until, started.paid_until); assert.equal(billing.cashSession(2, 'cash-trigger').active, 1);
});

test('restart pauses an expired session without debit and missed whole hours are never back-billed', () => {
  const f = fixture(); let billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 1500, 'restart-funds'); grantOrganizer(f); billing.startCash({ userId: 2, tableId: 'cash-restart', idempotencyKey: 'restart-start' });
  f.advance(HOUR); billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  assert.equal(billing.cashSession(2, 'cash-restart').active, 0); assert.equal(billing.account(2).balance_cents, 1000);
  billing.startCash({ userId: 2, tableId: 'cash-missed', idempotencyKey: 'missed-start' }); assert.equal(billing.account(2).balance_cents, 500);
  f.advance(2 * HOUR); assert.equal(billing.canDeal('cash-missed'), false); assert.equal(billing.cashSession(2, 'cash-missed').active, 0); assert.equal(billing.account(2).balance_cents, 500);
});

test('published tariffs retain the contracted cent values', () => {
  const { cash_hour_tiers, ...fixed } = ORGANIZER_TARIFFS;
  assert.deepEqual(fixed, { membership: 900, cash_setup: 1000, tournament_setup: 500, spin_setup: 300, reschedule: 100, cash_hour: 500, cash_start: 500 });
  assert.deepEqual(cash_hour_tiers, [
    { through: 50, cents: 500 }, { through: 100, cents: 400 }, { through: 200, cents: 300 },
    { through: 500, cents: 200 }, { through: null, cents: 100 },
  ]);
});

test('lifetime paid cash hours cross every price boundary without retroactive discounts or duplicate renewal', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 200000, 'tier-funds'); grantOrganizer(f);
  billing.startCash({ userId: 2, tableId: 'tier-table', idempotencyKey: 'tier-start' });
  let spent = 0;
  for (let hour = 1; hour <= 501; hour++) {
    if (hour > 1) { f.advance(HOUR); billing.tickCash(); }
    assert.equal(billing.canDeal('tier-table'), true);
    const cents = hour <= 50 ? 500 : hour <= 100 ? 400 : hour <= 200 ? 300 : hour <= 500 ? 200 : 100;
    spent += cents;
    const entry = billing.history(2).find((row) => row.kind === 'cash_hour');
    assert.equal(entry.amount_cents, -cents, `hour ${hour}`);
    assert.deepEqual(JSON.parse(entry.metadata), { paid_hour: hour, rate_cents: cents });
    assert.equal(billing.account(2).cash_usage.paid_hours, hour);
    assert.equal(billing.account(2).balance_cents, 200000 - spent);
  }
  assert.equal(spent, 135100);
  assert.deepEqual(billing.account(2).cash_usage, { paid_hours: 501, next_hour: 502, next_hour_cents: 100 });
  assert.equal(createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' }).account(2).cash_usage.paid_hours, 501, 'restart keeps the lifetime count');
  assert.equal(billing.account(3).cash_usage.next_hour_cents, 500, 'other organizers do not inherit a discount');
  f.db.close();
});

test('multiple cash tables share one hour count; failed charges, free resumes and retries do not advance it', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 49 * 500 + 900 + 400, 'shared-tier-funds'); grantOrganizer(f);
  for (let i = 1; i <= 49; i++) {
    billing.startCash({ userId: 2, tableId: `old-${i}`, idempotencyKey: `old-${i}` });
    billing.stopCash({ userId: 2, tableId: `old-${i}` });
  }
  const a = { userId: 2, tableId: 'a', idempotencyKey: 'start-a' };
  const b = { userId: 2, tableId: 'b', idempotencyKey: 'start-b' };
  billing.startCash(a); billing.startCash(b); billing.startCash(a);
  assert.equal(billing.account(2).cash_usage.paid_hours, 51);
  assert.equal(billing.account(2).balance_cents, 400);
  f.advance(HOUR); billing.tickCash();
  assert.equal(billing.cashSession(2, 'a').active, 1);
  assert.equal(billing.cashSession(2, 'b').active, 0);
  assert.equal(billing.account(2).cash_usage.paid_hours, 52);
  billing.stopCash({ userId: 2, tableId: 'a' });
  billing.startCash({ ...a, idempotencyKey: 'resume-a' });
  assert.equal(billing.account(2).cash_usage.paid_hours, 52);
  assert.throws(() => billing.startCash({ ...b, idempotencyKey: 'unfunded-b' }), /Insufficient/);
  assert.equal(billing.account(2).cash_usage.paid_hours, 52);
  assert.equal(billing.account(2).balance_cents, 0);
  f.db.close();
});

test('service-credit topup refunds reserve available balance and settle externally without another transfer', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 2000, 'provider-refund-source');
  const reserved = billing.reserveCreditRefund({ userId: 2, originalReference: 'provider-refund-source', amountCents: 700, requestId: 'refund-request-1', actor: 1, reason: 'Customer requested a partial refund' });
  assert.equal(reserved.status, 'reserved'); assert.equal(billing.account(2).balance_cents, 1300);
  assert.deepEqual(billing.reserveCreditRefund({ userId: 2, originalReference: 'provider-refund-source', amountCents: 700, requestId: 'refund-request-1', actor: 1, reason: 'Customer requested a partial refund' }), reserved);
  assert.throws(() => billing.reserveCreditRefund({ userId: 2, originalReference: 'provider-refund-source', amountCents: 701, requestId: 'refund-request-1', actor: 1, reason: 'Changed request' }), (error) => error.code === 'refund_conflict');
  const paid = billing.markCreditRefundPaid({ requestId: 'refund-request-1', externalReference: 'processor-refund-1', actor: 1 });
  assert.equal(paid.status, 'paid'); assert.equal(billing.markCreditRefundPaid({ requestId: 'refund-request-1', externalReference: 'processor-refund-1', actor: 1 }).status, 'paid');
  assert.equal(billing.account(2).balance_cents, 1300, 'external payment never credits or debits service credits again');
  assert.equal(billing.history(2).filter((entry) => entry.kind === 'credit_refund_reserved').length, 1);
  assert.equal(billing.getCreditRefund('refund-request-1').external_reference, 'processor-refund-1');
  assert.equal(billing.listCreditRefunds({ userId: 2 }).length, 1);
});

test('refund reservation enforces original topup ownership, remaining value, operators, and available credits', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'off' });
  fund(billing, 1000, 'bounded-source'); fund(billing, 500, 'foreign-source', 3);
  assert.throws(() => billing.reserveCreditRefund({ userId: 2, originalReference: 'foreign-source', amountCents: 100, requestId: 'foreign', actor: 1, reason: 'Wrong customer' }), (error) => error.code === 'refund_source_invalid');
  assert.throws(() => billing.reserveCreditRefund({ userId: 2, originalReference: 'topup:bounded-source', amountCents: 100, requestId: 'canonical-prefix-rejected', actor: 1, reason: 'Only raw provider receipts are accepted' }), (error) => error.code === 'refund_source_invalid');
  assert.throws(() => billing.reserveCreditRefund({ userId: 2, originalReference: 'bounded-source', amountCents: 100, requestId: 'not-operator', actor: 2, reason: 'Unauthorized request' }), (error) => error.code === 'operator_required');
  assert.equal(billing.account(2).balance_cents, 1000, 'invalid operator never reserves credits');
  billing.reserveCreditRefund({ userId: 2, originalReference: 'bounded-source', amountCents: 600, requestId: 'partial-a', actor: 1, reason: 'First partial refund' });
  assert.throws(() => billing.reserveCreditRefund({ userId: 2, originalReference: 'bounded-source', amountCents: 401, requestId: 'over-original', actor: 1, reason: 'Too much against receipt' }), (error) => error.code === 'refund_source_exhausted');
  fund(billing, 800, 'available-source'); f.db.prepare('UPDATE organizer_billing_accounts SET balance_cents=100 WHERE user_id=2').run();
  assert.throws(() => billing.reserveCreditRefund({ userId: 2, originalReference: 'available-source', amountCents: 500, requestId: 'over-balance', actor: 1, reason: 'Not enough unused credits' }), (error) => error.code === 'insufficient_credit');
  f.db.prepare("INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,metadata,created_at) VALUES (2,'membership',-1,'not-a-topup','{}',?)").run(new Date(f.now()).toISOString());
  assert.throws(() => billing.reserveCreditRefund({ userId: 2, originalReference: 'not-a-topup', amountCents: 1, requestId: 'wrong-kind', actor: 1, reason: 'Wrong ledger kind' }), (error) => error.code === 'refund_source_invalid');
});

test('reserved refunds cancel once with restored credits while paid references remain globally immutable', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 1500, 'cancel-source');
  billing.reserveCreditRefund({ userId: 2, originalReference: 'cancel-source', amountCents: 500, requestId: 'cancel-me', actor: 1, reason: 'Reserve before processor call' });
  const cancelled = billing.cancelCreditRefund({ requestId: 'cancel-me', actor: 1, reason: 'Processor rejected the refund' });
  assert.equal(cancelled.status, 'cancelled'); assert.equal(billing.account(2).balance_cents, 1500);
  assert.equal(billing.cancelCreditRefund({ requestId: 'cancel-me', actor: 1, reason: 'Processor rejected the refund' }).status, 'cancelled');
  assert.throws(() => billing.markCreditRefundPaid({ requestId: 'cancel-me', externalReference: 'cannot-pay-cancelled', actor: 1 }), (error) => error.code === 'refund_state');
  billing.reserveCreditRefund({ userId: 2, originalReference: 'cancel-source', amountCents: 400, requestId: 'paid-one', actor: 1, reason: 'Paid refund one' });
  billing.markCreditRefundPaid({ requestId: 'paid-one', externalReference: 'external-global-1', actor: 1 });
  assert.throws(() => billing.markCreditRefundPaid({ requestId: 'paid-one', externalReference: 'changed-external', actor: 1 }), (error) => error.code === 'refund_conflict');
  billing.reserveCreditRefund({ userId: 2, originalReference: 'cancel-source', amountCents: 300, requestId: 'paid-two', actor: 1, reason: 'Paid refund two' });
  assert.throws(() => billing.markCreditRefundPaid({ requestId: 'paid-two', externalReference: 'external-global-1', actor: 1 }), (error) => error.code === 'external_refund_conflict');
  assert.throws(() => billing.cancelCreditRefund({ requestId: 'paid-one', actor: 1, reason: 'Cannot cancel paid refund' }), (error) => error.code === 'refund_state');
  assert.equal(billing.history(2).filter((entry) => entry.kind === 'credit_refund_cancelled').length, 1);
});

test('financial recovery refunds existing banned payers but never creates accounts for unknown users', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(billing, 1200, 'closed-payer-source'); f.db.prepare('UPDATE users SET banned=1 WHERE id=2').run();
  const reserved = billing.reserveCreditRefund({ userId: 2, originalReference: 'closed-payer-source', amountCents: 400, requestId: 'closed-cancel', actor: 1, reason: 'Refund a closed payer account' });
  assert.equal(reserved.status, 'reserved');
  assert.equal(billing.cancelCreditRefund({ requestId: 'closed-cancel', actor: 1, reason: 'External processor rejected it' }).status, 'cancelled');
  billing.reserveCreditRefund({ userId: 2, originalReference: 'closed-payer-source', amountCents: 500, requestId: 'closed-paid', actor: 1, reason: 'Refund a closed payer externally' });
  assert.equal(billing.markCreditRefundPaid({ requestId: 'closed-paid', externalReference: 'closed-payer-external-1', actor: 1 }).status, 'paid');
  assert.equal(f.db.prepare('SELECT balance_cents FROM organizer_billing_accounts WHERE user_id=2').get().balance_cents, 700);
  assert.throws(() => billing.reserveCreditRefund({ userId: 999, originalReference: 'closed-payer-source', amountCents: 1, requestId: 'unknown-payer', actor: 1, reason: 'Must not create an account' }), (error) => error.code === 'user_not_found');
  assert.equal(f.db.prepare('SELECT 1 FROM organizer_billing_accounts WHERE user_id=999').get(), undefined);
});

test('club entry credit pays hosting only, including renewals, and counts fully credited hours', () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  grantOrganizer(f);
  f.db.exec('BEGIN');
  billing.grantEntryFeeCredit({ organizerId: 2, amountCents: 950, reference: 'paid-entry' });
  f.db.exec('COMMIT');
  assert.equal(billing.account(2).balance_cents, 0);
  assert.throws(() => billing.subscribe({userId: 2, role: 'organizer', idempotencyKey: 'club-membership'}), /Insufficient/);
  fund(billing, 50);
  billing.startCash({userId: 2, tableId: 't', idempotencyKey: 'start-t'});
  assert.equal(billing.account(2).fee_credit_cents, 450);
  f.advance(HOUR);
  assert.equal(billing.canDeal('t'), true);
  const account = billing.account(2);
  assert.deepEqual([account.fee_credit_cents, account.balance_cents, account.cash_usage.paid_hours], [0, 0, 2]);
});

test('Organizer renewal follows prepayment and processes one debit after restart', () => {
  const f = fixture(), opts = { db: f.db, now: f.now, mode: 'enforce' };
  const b = createOrganizerBilling(opts);
  fund(b, 2700); grantOrganizer(f);
  assert.equal(b.account(2).organizer_auto_renew, false);
  assert.throws(() => b.setAutoRenew({ userId: 2, enabled: true, priceCents: 800 }));
  b.setAutoRenew({ userId: 2, enabled: true, priceCents: 900 });
  b.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'manual' });
  f.set('2027-01-01T00:00:00Z');
  b.renewDue();
  assert.equal(b.account(2).balance_cents, 1800);
  f.set('2027-02-01T00:00:00Z');
  createOrganizerBilling(opts).renewDue();
  b.renewDue();
  assert.equal(b.account(2).balance_cents, 900);
  assert.equal(b.account(2).memberships.organizer.expires_at, '2027-03-01T00:00:00.000Z');
  assert.equal(b.account(2).memberships.contributor.active, false);
  b.setAutoRenew({ userId: 2, enabled: false });
  f.set('2027-03-01T00:00:00Z');
  b.renewDue();
  assert.equal(b.account(2).balance_cents, 900);
});

test('insufficient credits stop renewal without collecting later deposits', () => {
  const f = fixture(), b = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  grantOrganizer(f);
  b.setAutoRenew({ userId: 2, enabled: true, priceCents: 900 });
  f.set('2027-01-01T00:00:00Z');
  b.renewDue();
  assert.equal(b.account(2).organizer_auto_renew, false);
  fund(b, 900); b.renewDue();
  assert.equal(b.account(2).balance_cents, 900);
  assert.equal(b.account(2).memberships.organizer.active, false);
});

test('renewal preferences are restricted to the signed-in active Organizer', async () => {
  const f = fixture(), billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  const route = createOrganizerBillingRoutes({ db: f.db, billing, requireUser: () => ({ id: 2 }),
    readBody: req => req.body, json: (res, status, value) => { res.value = value; } });
  const post = body => route({ method: 'POST', body }, {}, { pathname: '/api/marketplace/billing/auto-renew' });
  const consent = { enabled: true, priceCents: 900 };
  await assert.rejects(post(consent), { code: 'membership_required' });
  grantOrganizer(f);
  await assert.rejects(post({ ...consent, userId: 3 }), /Unexpected request field/);
  await assert.rejects(post({ enabled: 'false' }), /Choose whether/);
  await post(consent);
  assert.equal(billing.account(2).organizer_auto_renew, true);
  assert.equal(billing.account(3).organizer_auto_renew, false);
});

test('failed Organizer grant rolls back the renewal and permits a single retry', t => {
  const f = fixture(), opts = { db: f.db, now: f.now, mode: 'enforce' };
  const b = createOrganizerBilling({ ...opts, onOrganizerMembership() { throw Error('grant failed'); } });
  t.mock.method(console, 'error', () => {});
  grantOrganizer(f); fund(b, 1800);
  b.setAutoRenew({ userId: 2, enabled: true, priceCents: 900 });
  f.set('2027-01-01T00:00:00Z');
  b.renewDue();
  assert.equal(b.account(2).balance_cents, 1800);
  assert.equal(b.account(2).memberships.organizer.active, false);
  createOrganizerBilling(opts).renewDue();
  assert.equal(b.account(2).balance_cents, 900);
  assert.equal(b.history(2).filter(row => row.kind === 'membership').length, 1);
});

for (const trigger of ['tickCash', 'canDeal']) {
  test(trigger + ' preserves a funded table at membership expiry before the scheduled scan', () => {
    const f = fixture(), b = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
    grantOrganizer(f, new Date(f.now() + 1000).toISOString());
    fund(b, 1400);
    b.setAutoRenew({ userId: 2, enabled: true, priceCents: 900 });
    b.startCash({ userId: 2, tableId: 'live', idempotencyKey: 'live-start' });
    f.advance(1000);
    if (trigger === 'tickCash') b.tickCash();
    assert.equal(b.canDeal('live'), true);
    b.renewDue();
    assert.equal(b.account(2).balance_cents, 0);
    assert.equal(b.history(2).filter(row => row.kind === 'membership').length, 1);
  });
}

test('promotional credits require admin issuance and active roles, respect limits, and never duplicate', () => {
  const f = fixture();
  const b = createOrganizerBilling({ db:f.db, now:f.now, mode:'enforce' });
  const promo = { code:'A'.repeat(32), audience:'organizer', amountCents:325, limit:1, expiresAt:new Date(f.now()+HOUR).toISOString() };
  assert.throws(() => b.createPromo(2,promo), /operator/);
  assert.throws(() => b.createPromo(1,{...promo,amountCents:-1}), /amount/i);
  b.createPromo(1,promo);
  assert.throws(() => b.claimPromo(2,promo.code), /membership/i);
  f.db.exec("INSERT INTO organizer_billing_memberships VALUES(2,'organizer',1,'2099-01-01'),(3,'organizer',1,'2099-01-01'),(3,'contributor',1,'2099-01-01')");
  assert.equal(b.claimPromo(2,promo.code.toLowerCase()).amountCents,325);
  assert.throws(() => b.claimPromo(2,promo.code), /already/i);
  assert.throws(() => b.claimPromo(3,promo.code), /limit/i);
  assert.equal(b.wallet(2,null).balance_cents,325);
  assert.equal(b.history(2)[0].kind,'promotional_credit');
  assert.equal(b.listPromos(1)[0].claimed,1);
  const creator = {...promo,code:'B'.repeat(32),audience:'creator'};
  b.createPromo(1,creator);
  assert.throws(() => b.claimPromo(2,creator.code), /membership/i);
  b.claimPromo(3,creator.code);
  const both = {...promo,code:'C'.repeat(32),audience:'both'};
  b.createPromo(1,both);
  b.stopPromo(1,both.code);
  assert.throws(() => b.claimPromo(2,both.code), /inactive/i);
  b.createPromo(1,{...both,code:'D'.repeat(32)});
  f.advance(HOUR);
  assert.throws(() => b.claimPromo(2,'D'.repeat(32)), /inactive/i);
  assert.equal(b.history(2).length,1);
});

test('wallet distinguishes both welcome gifts without exposing references', () => {
  const f = fixture();
  const b = createOrganizerBilling({db:f.db,now:f.now,mode:'enforce'});
  fund(b,1800);
  for (const role of ['organizer','contributor']) {
    b.subscribe({userId:2,role,idempotencyKey:role});
    b.claimWelcome(2,role);
  }
  const gifts = b.wallet(2,null).entries.filter(row=>row.kind==='welcome_credit');
  assert.deepEqual(gifts.map(row=>row.role),['contributor','organizer']);
  assert.ok(gifts.every(row=>!('reference' in row)));
});

test('welcome is paid once per role, account bound and expires exactly after 30 days', () => {
  const f = fixture();
  const b = createOrganizerBilling({ db:f.db, now:f.now, mode:'enforce' });
  const pay = (role,idempotencyKey) => b.subscribe({userId:2,role,idempotencyKey});
  assert.throws(() => pay('organizer','first'), /insufficient/i);
  assert.deepEqual(b.welcome(2),[]);
  fund(b,3600);
  pay('organizer','first'); pay('organizer','first'); pay('organizer','renew');
  pay('contributor','creator');
  assert.equal(b.welcome(2).length,2);
  assert.throws(() => b.claimWelcome(3,'organizer'),/expired/i);
  assert.equal(b.claimWelcome(2,'organizer').amountCents,300);
  assert.equal(b.account(2).balance_cents,1200);
  assert.throws(() => b.claimWelcome(2,'organizer'),/used/i);
  f.advance(30*24*HOUR);
  assert.deepEqual(b.welcome(2),[]);
  assert.throws(() => b.claimWelcome(2,'contributor'),/expired/i);
  pay('contributor','later');
  assert.deepEqual(b.welcome(2),[]);
});

test('spent funding cannot be refunded with later gifts, including after a refund cancellation', () => {
  const f = fixture();
  const b = createOrganizerBilling({db:f.db,now:f.now,mode:'enforce'});
  fund(b,900,'spent');
  b.subscribe({userId:2,role:'organizer',idempotencyKey:'paid'});
  b.claimWelcome(2,'organizer');
  const reserve = (originalReference,amountCents,requestId) => b.reserveCreditRefund({userId:2,actor:1,reason:'test',originalReference,amountCents,requestId});
  assert.throws(()=>reserve('spent',1,'blocked'),/paid service credits/);
  fund(b,100,'fresh');
  reserve('fresh',100,'hold');
  assert.throws(()=>reserve('spent',1,'again'),/paid service credits/);
  b.cancelCreditRefund({actor:1,requestId:'hold',reason:'cancel'});
  b.purchaseSqueeze3d({userId:2,plan:'monthly',idempotencyKey:'service'});
  reserve('fresh',100,'retry');
  assert.equal(b.account(2).balance_cents,200);
  assert.throws(()=>reserve('spent',1,'last'),/paid service credits/);
});

test('legacy chip purchases cannot leave a phantom restriction on a later paid top-up', () => {
  const f = fixture();
  const b = createOrganizerBilling({db:f.db,now:f.now,mode:'enforce'});
  f.db.exec(`INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,created_at) VALUES
    (2,'coupon_credit',300,'legacy-gift','2026-01-01'),(2,'chip_pack',-300,'legacy-pack','2026-01-02')`);
  fund(b,100,'later-paid');
  b.reserveCreditRefund({userId:2,actor:1,reason:'test',originalReference:'later-paid',amountCents:100,requestId:'paid-only'});
  assert.equal(b.account(2).balance_cents,0);
});

test('cancelling a legacy refund restores the restricted part of that reservation', () => {
  const f = fixture();
  const b = createOrganizerBilling({db:f.db,now:f.now,mode:'enforce'});
  fund(b,900,'spent');
  b.subscribe({userId:2,role:'organizer',idempotencyKey:'paid'});
  b.claimWelcome(2,'organizer');
  f.db.exec(`INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,created_at) VALUES
    (2,'credit_refund_reserved',-300,'credit-refund:legacy:reserve','2026-02-01'),
    (2,'credit_refund_cancelled',300,'credit-refund:legacy:cancel','2026-02-02')`);
  assert.throws(()=>b.reserveCreditRefund({userId:2,actor:1,reason:'test',originalReference:'spent',amountCents:1,requestId:'blocked'}),/paid service credits/);
});

test('owner waiver covers hosting and both roles without credits, survives expiry and follows admin revocation', () => {
  const f = fixture();
  f.db.exec('UPDATE users SET is_admin=1 WHERE id=2');
  const options = { db:f.db, now:f.now, mode:'enforce' };
  assert.equal(createOrganizerBilling(options).membershipActive(2,'contributor'),false);
  const b = createOrganizerBilling({...options, ownerWaiverId:2});
  assert.equal(b.membershipActive(1,'organizer'),false);
  assert.equal(b.membershipActive(2,'contributor'),true);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM temp.effective_service_memberships WHERE user_id=2").get().n,2);
  assert.equal(b.membershipActive(2,'organizer'),true);
  assert.equal(b.account(2).organizer_free_week.available,false);
  assert.throws(()=>b.startFreeWeek({userId:2}),/covered/);
  assert.equal(b.squeeze3dAccount(2).entitlement.active,true);
  b.setup({userId:2, kind:'cash', resourceId:'owner-table', idempotencyKey:'owner-setup', create:()=>({id:'owner-table'})});
  assert.equal(b.history(2)[0].amount_cents,0);
  assert.equal(JSON.parse(b.history(2)[0].metadata).owner_waiver,true);
  assert.equal(b.account(2).balance_cents,0);
  b.startCash({userId:2,tableId:"owner-table",idempotencyKey:"owner-hour"});
  assert.equal(b.account(2).cash_usage.paid_hours,0);
  assert.throws(()=>b.subscribe({userId:2,role:'organizer',idempotencyKey:'owner-subscribe'}),/covered/);
  assert.equal(b.welcome(2).length,0);
  f.db.exec('UPDATE users SET banned=1 WHERE id=2');
  assert.equal(b.membershipActive(2,'contributor'),false);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM temp.effective_service_memberships').get().n,0);
  f.db.exec('UPDATE users SET banned=0,is_admin=0 WHERE id=2');
  assert.equal(b.membershipActive(2,'organizer'),false);
  assert.equal(b.squeeze3dAccount(2).entitlement.active,false);
});

test('a cancelled tournament returns its setup fee once, to the balances that paid it', () => {
  const f = fixture(), b = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(b, 2000, 'refund-funds'); grantOrganizer(f);
  const setup = (id, kind = 'tournament') => b.setup({ userId: 2, kind, resourceId: id, idempotencyKey: `create-${id}`, create: () => ({ id }) });
  setup('evt-1');
  assert.equal(b.account(2).balance_cents, 2000 - ORGANIZER_TARIFFS.tournament_setup);
  assert.equal(b.refundTournamentSetup({ userId: 3, tournamentId: 'evt-1' }), 0, 'only the organizer who paid');
  assert.equal(b.refundTournamentSetup({ userId: 2, tournamentId: 'evt-1' }), 500);
  assert.equal(b.refundTournamentSetup({ userId: 2, tournamentId: 'evt-1' }), 0, 'a repeated cancellation returns nothing');
  assert.equal(b.account(2).balance_cents, 2000);
  assert.equal(b.history(2).filter((row) => row.kind === 'setup_refund').length, 1);
  setup('table-1', 'cash');
  assert.equal(b.refundTournamentSetup({ userId: 2, tournamentId: 'table-1' }), 0, 'other games keep their fee');
  const before = b.account(2).balance_cents;
  f.db.exec('BEGIN'); b.grantEntryFeeCredit({ organizerId: 2, reference: 'entry-1', amountCents: 200 }); f.db.exec('COMMIT');
  setup('evt-2');
  assert.equal(b.account(2).balance_cents, before - 300);
  assert.equal(b.account(2).fee_credit_cents, 0);
  assert.equal(b.refundTournamentSetup({ userId: 2, tournamentId: 'evt-2' }), 500);
  assert.equal(b.account(2).balance_cents, before);
  assert.equal(b.account(2).fee_credit_cents, 200, 'fee credit goes back as fee credit');
});

test('granted credits returned by a cancellation stay granted credits', () => {
  const f = fixture(), b = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(b, 1000, 'paid-funds'); grantOrganizer(f);
  f.db.exec(`UPDATE organizer_billing_accounts SET balance_cents=balance_cents+300 WHERE user_id=2;
    INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,created_at) VALUES (2,'coupon_credit',300,'gift','2026-01-31')`);
  assert.equal(serviceOnlyCents(f.db, 2), 300);
  b.setup({ userId: 2, kind: 'tournament', resourceId: 'evt', idempotencyKey: 'create-evt', create: () => ({ id: 'evt' }) });
  assert.equal(serviceOnlyCents(f.db, 2), 0, 'the fee used the gift first');
  b.refundTournamentSetup({ userId: 2, tournamentId: 'evt' });
  assert.equal(b.account(2).balance_cents, 1300);
  assert.equal(serviceOnlyCents(f.db, 2), 300, 'the gift is a gift again, not refundable money');
});

test('an entry bonus that paid a returned setup fee can still be taken back', () => {
  const f = fixture(), b = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  fund(b, 1000, 'bonus-funds'); grantOrganizer(f);
  const inside = (work) => { f.db.exec('BEGIN'); const result = work(); f.db.exec('COMMIT'); return result; };
  inside(() => b.grantHouse({ organizerId: 2, playerId: 3, orderId: 'order-1', platformShareCents: 100 }));
  b.setup({ userId: 2, kind: 'tournament', resourceId: 'evt', idempotencyKey: 'create-evt', create: () => ({ id: 'evt' }) });
  b.refundTournamentSetup({ userId: 2, tournamentId: 'evt' });
  assert.equal(b.account(2).balance_cents, 1100);
  assert.equal(inside(() => b.reverseHouse({ organizerId: 2, orderId: 'order-1' })), 100);
  assert.equal(b.account(2).balance_cents, 1000, 'only the organizer\'s own money is left');
});

for (const refundFirst of [true, false]) test(`a refunded entry keeps no credit when its tournament is cancelled ${refundFirst ? 'after' : 'before'} the refund`, () => {
  const f = fixture(), b = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  f.db.exec('CREATE TABLE club_entry_orders(id TEXT PRIMARY KEY,reference TEXT); CREATE TABLE club_entry_refunds(order_id TEXT PRIMARY KEY)');
  fund(b, 1000, 'order-funds'); grantOrganizer(f);
  const inside = (work) => { f.db.exec('BEGIN'); const result = work(); f.db.exec('COMMIT'); return result; };
  const enter = (id, playerId) => inside(() => {
    f.db.prepare('INSERT INTO club_entry_orders VALUES (?,?)').run(id, `club-entry:${id}`);
    b.grantEntryFeeCredit({ organizerId: 2, reference: `club-entry:${id}`, amountCents: 64 });
    b.grantHouse({ organizerId: 2, playerId, orderId: id, platformShareCents: 100 });
  });
  const refundEntry = (id) => inside(() => {
    b.reverseEntryFeeCredit({ organizerId: 2, reference: `club-entry:${id}`, amountCents: 64 });
    b.reverseHouse({ organizerId: 2, orderId: id });
    f.db.prepare('INSERT INTO club_entry_refunds VALUES (?)').run(id);
  });
  const setup = (id) => b.setup({ userId: 2, kind: 'tournament', resourceId: id, idempotencyKey: id, create: () => ({ id }) });
  const cancel = (id) => b.refundTournamentSetup({ userId: 2, tournamentId: id });
  const held = () => [b.account(2).balance_cents, b.account(2).fee_credit_cents];
  enter('order-1', 3); enter('order-2', 1);
  setup('evt');
  const steps = [() => refundEntry('order-1'), () => cancel('evt')];
  for (const step of refundFirst ? steps : steps.reverse()) step();
  assert.deepEqual(held(), [1100, 64], "only the other entry's credits are left");
  assert.equal(cancel('evt'), 0);
  assert.deepEqual(held(), [1100, 64], 'cancelling again takes and returns nothing');
  assert.equal(serviceOnlyCents(f.db, 2), 100);
  setup('evt-2');
  assert.equal(cancel('evt-2'), 500, 'a later event returns its whole fee');
  assert.deepEqual(held(), [1100, 64]);
  refundEntry('order-2');
  assert.deepEqual(held(), [1000, 0], "only the organizer's own money is left");
});

test('a refunded entry whose credits paid for a table takes nothing from a later entry', () => {
  const f = fixture(), b = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  f.db.exec('CREATE TABLE club_entry_orders(id TEXT PRIMARY KEY,reference TEXT); CREATE TABLE club_entry_refunds(order_id TEXT PRIMARY KEY)');
  fund(b, 2000, 'used-funds'); grantOrganizer(f);
  const inside = (work) => { f.db.exec('BEGIN'); work(); f.db.exec('COMMIT'); };
  const setup = (id, kind) => b.setup({ userId: 2, kind, resourceId: id, idempotencyKey: id, create: () => ({ id }) });
  inside(() => b.grantHouse({ organizerId: 2, playerId: 3, orderId: 'old', platformShareCents: 100 }));
  setup('table', 'cash');
  inside(() => { b.reverseHouse({ organizerId: 2, orderId: 'old' }); f.db.exec("INSERT INTO club_entry_refunds VALUES ('old')"); });
  inside(() => b.grantHouse({ organizerId: 2, playerId: 1, orderId: 'new', platformShareCents: 100 }));
  const before = b.account(2).balance_cents;
  setup('evt', 'tournament');
  assert.equal(b.refundTournamentSetup({ userId: 2, tournamentId: 'evt' }), 500);
  assert.equal(b.account(2).balance_cents, before);
});
