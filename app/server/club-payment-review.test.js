// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createOrganizerBilling } from './organizer-billing.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createClubEntryLedger } from './club-entry-ledger.js';
import { createAdminNervixPayRoutes } from './admin-nervixpay.js';
import { reconcileClubPayments, hasOpenClubPaymentReview } from './club-payment-review.js';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const usdc = cents => String(BigInt(cents) * 10n ** 16n);

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY,login TEXT,nick TEXT,avatar TEXT,country TEXT,is_admin INTEGER DEFAULT 0,banned INTEGER DEFAULT 0,deleted_at TEXT);
    INSERT INTO users(id,login,nick,is_admin) VALUES(1,'admin','Admin',1),(2,'host','Host',0),(3,'player','Player',0),(4,'creator','Creator',0);
    CREATE TABLE audit_log(id INTEGER PRIMARY KEY,actor TEXT,action TEXT,detail TEXT,created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE tables(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER,status TEXT,start_at TEXT,entrants INTEGER);
    CREATE TABLE hands(id INTEGER PRIMARY KEY,table_id TEXT,created_at TEXT);
    CREATE TABLE organizer_chip_journals(id INTEGER PRIMARY KEY,organizer_id INTEGER,kind TEXT,amount INTEGER,created_at TEXT);`);
  let time = Date.parse('2026-12-24T12:00:00Z');
  const now = () => (time += 1);
  const billing = createOrganizerBilling({ db, now, mode: 'enforce' }), clubs = createOrganizerClubs({ db, now });
  db.exec(`INSERT INTO organizer_billing_memberships VALUES(2,'organizer',1,'2099-01-01');
    INSERT INTO organizer_club_profiles(owner_id,name,description,entry_fee_cents,created_at,updated_at) VALUES(2,'Club','',100,'','')`);
  const ledger = createClubEntryLedger({ db, clubs, grantHouse: billing.grantHouse, grantCredit: billing.redeemCredit, grantBonus: billing.grantEntryFeeCredit, publisherUserId: 4, merchantId: 'merchant', now });
  let reply; const payments = [];
  const provider = { ready: async () => true, recentPayments: async () => payments.slice(0, 100),
    paymentsFor: async reference => payments.filter(p => p.customerReference === reference) };
  const handler = createAdminNervixPayRoutes({ db, getSetting: (_k, fallback) => fallback, setSetting() {}, organizerClubs: clubs, billing, env: {}, now,
    json: (_res, status, data) => { reply = { status, data }; }, requireAdmin: () => ({ id: 1, login: 'admin' }), readBody: async req => req.body });
  const f = { db, clubs, ledger, payments, billing,
    order: ledger.create({ organizerId: 2, userId: 3, quotedFeeCents: 100, paymentLinkId: 'link', idempotencyKey: 'key' }),
    /** The newest payment comes first, as in the merchant's list. */
    pays(n, over = {}) {
      const paidAt = new Date(now() + n).toISOString();
      payments.unshift({ id: id(n), paymentLinkId: 'link', customerReference: f.order.reference, status: 'paid', test: false, network: 'bnb', currencyToken: 'USDC',
        amountBaseUnits: usdc(100), amountReceivedBaseUnits: usdc(100), transactionId: `0xpaid-${n}`, paidAt, recipientWallet: 'wallet', ...over });
    },
    check: () => reconcileClubPayments({ db, ledger, provider, now }),
    call: async (method, path, body) => { reply = null; await handler({ method, body }, {}, new URL('http://local/api/admin/nervixpay' + path)); return reply; },
    reviews: async () => (await f.call('GET', '/overview')).data.clubPaymentReviews,
    resolve: (n, body) => f.call('POST', `/club-payments/${id(n)}/resolve`, { resolution: 'refunded', sent: true, reference: '0xsent-back', reason: 'Paid twice', ...body }),
  };
  return f;
}

test('a player who closed the page after paying gets access from the next check', async () => {
  const f = fixture(); f.pays(1);
  assert.equal(await f.check(), 1);
  assert.equal(f.clubs.canEnter(2, 3), true); assert.deepEqual(await f.reviews(), []);
  assert.equal(await f.check(), 0, 'reading the same payment again changes nothing');
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM club_entry_payments').get().n, 1);
});

test('a payment pushed out of the merchant list before it was seen still opens the club', async () => {
  const f = fixture(); f.pays(1);
  for (let n = 2; n <= 101; n++) f.pays(n, { customerReference: `other-${n}` });
  assert.equal(await f.check(), 1);
  assert.equal(f.clubs.canEnter(2, 3), true);
});

test('a second payment of the same checkout is kept for review, in one check or a later one', async () => {
  for (const together of [true, false]) {
    const f = fixture(); f.pays(1);
    if (!together) await f.check();
    f.pays(2); await f.check(); await f.check();
    assert.equal(f.db.prepare('SELECT transaction_id t FROM club_entry_payments').get().t, '0xpaid-1', 'the first payment opens the club');
    const [review, ...more] = await f.reviews();
    assert.equal(more.length, 0); assert.equal(review.problem, 'second_payment');
    assert.equal(review.received_cents, 100); assert.equal(review.buyer_nick, 'Player'); assert.equal(review.club_name, 'Club');
    assert.equal(f.ledger.earnings(4).orders, 1, 'the extra money is no sale');
    assert.equal((await f.call('GET', '/overview')).data.orderCounts.clubPaymentReview, 1);
  }
});

test('too little money or the wrong coin gives no access and is kept for review; the right payment still works', async () => {
  for (const wrong of [{ amountReceivedBaseUnits: usdc(60) }, { currencyToken: 'DAI' }]) {
    const f = fixture(); f.pays(1, wrong);
    assert.equal(await f.check(), 0); assert.equal(f.clubs.canEnter(2, 3), false);
    const [review] = await f.reviews();
    assert.equal(review.problem, 'wrong_payment'); assert.equal(review.received_cents, wrong.currencyToken ? null : 60);
    assert.equal(hasOpenClubPaymentReview(f.db, f.order.id), true);
    f.pays(2); assert.equal(await f.check(), 1); assert.equal(f.clubs.canEnter(2, 3), true);
    assert.equal((await f.reviews()).length, 1, 'the first payment still waits for a decision');
  }
});

test('unpaid, test and foreign payments are ignored', async () => {
  const f = fixture();
  f.pays(1, { status: 'pending' }); f.pays(2, { test: true }); f.pays(3, { customerReference: 'club-entry:someone-else' });
  assert.equal(await f.check(), 0); assert.deepEqual(await f.reviews(), []);
});

test('a refund is recorded once, with its own transaction', async () => {
  const f = fixture(); f.pays(1); f.pays(2); f.pays(3); await f.check();
  assert.equal((await f.resolve(2, { sent: false })).status, 400, 'the money goes first');
  assert.equal((await f.resolve(2, { reference: '0xPAID-1' })).status, 400, 'a player payment is no refund');
  assert.equal((await f.resolve(2, { reference: '0xpaid-2' })).status, 400);
  assert.equal((await f.resolve(2, { reason: '' })).status, 400);
  assert.equal((await f.resolve(9)).status, 404);
  assert.equal((await f.resolve(2)).status, 200);
  assert.equal((await f.resolve(2)).status, 409);
  assert.equal((await f.resolve(3, { reference: '0xSENT-back' })).status, 409, 'one refund closes one payment');
  const entry = await f.call('POST', `/club-orders/${f.order.id}/refund`, { sent: true, amountCents: 100, reference: '0xsent-back', reason: 'Player asked' });
  assert.equal(entry.status, 409, 'nor does it refund the entry itself');
  assert.equal((await f.resolve(3, { resolution: 'dismissed', reference: undefined, sent: undefined })).status, 200);
  await f.check();
  assert.deepEqual((await f.reviews()).map(r => r.resolution).sort(), ['dismissed', 'refunded'], 'a closed review does not come back');
  assert.equal(f.clubs.canEnter(2, 3), true, 'the entry stays');
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='admin_club_payment_reviewed'").get().n, 2);
});

test('the console opens on a server that never took a club payment', async () => {
  const f = fixture();
  f.db.exec('PRAGMA foreign_keys=OFF; DROP TABLE club_entry_payments; DROP TABLE club_creator_earnings; DROP TABLE club_coupon_spends; DROP TABLE club_coupons; DROP TABLE club_entry_orders');
  const overview = await f.call('GET', '/overview');
  assert.equal(overview.status, 200); assert.deepEqual(overview.data.clubPaymentReviews, []);
  assert.equal(overview.data.orderCounts.clubPaymentReview, 0);
});
