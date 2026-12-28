// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAdminCreatorsRoutes, diagnoseCreatorCheckout } from './admin-creators.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { ensureMarketplaceSchema } from './marketplace.js';
import { createMarketplaceCommerce } from './marketplace-commerce.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';

function makeHarness(t, initialIso = '2026-12-10T12:00:00.000Z') {
  let nowMs = Date.parse(initialIso);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nick TEXT NOT NULL,
      email TEXT DEFAULT '', avatar TEXT DEFAULT '', banned INTEGER DEFAULT 0,
      chat_muted INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0, balance INTEGER DEFAULT 0,
      play_chips INTEGER DEFAULT 0, tickets INTEGER DEFAULT 0, gems INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')), deleted_at TEXT
    );
    CREATE TABLE audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE contributor_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'submitted',
      created_at TEXT DEFAULT (datetime('now'))
    );
    INSERT INTO users (id, login, nick, email, is_admin) VALUES
      (1, 'admin', 'Owner', 'owner@op.test', 1),
      (2, 'creator_ok', 'Creator Studio', 'c1@op.test', 0),
      (3, 'creator_blocked', 'Blocked Dev', 'c2@op.test', 0),
      (4, 'buyer_1', 'Buyer One', 'b1@op.test', 0);
  `);

  const billing = createOrganizerBilling({ db, now: () => nowMs, mode: 'enforce' });
  ensureMarketplaceSchema(db);
  const commerce = createMarketplaceCommerce({ db, now: () => nowMs, membershipActive: () => true });

  const settings = new Map([['marketplace_auto_checkout', true]]);
  const getSetting = (k, fallback) => (settings.has(k) ? settings.get(k) : fallback);
  const futureIso = new Date(nowMs + 30 * 86_400_000).toISOString();

  db.prepare("INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at) VALUES (2, 'contributor', 1, ?)").run(futureIso);
  db.prepare("INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at) VALUES (3, 'contributor', 1, ?)").run(futureIso);

  const pub1 = commerce.registerPublisher({ ownerUserId: 2, displayName: 'Creator Studio', kind: 'company', nervixpayMerchantId: UUID_1 });
  commerce.reviewPublisher({ publisherId: pub1.id, status: 'approved', actor: 'admin', reason: 'Verified publisher' });
  commerce.creditPublisher({ publisherId: pub1.id, amountCents: 10000, reference: 'topup-1', actor: 'admin' });

  const pub2 = commerce.registerPublisher({ ownerUserId: 3, displayName: 'Blocked Studio', kind: 'individual', nervixpayMerchantId: 'not-a-uuid' });

  db.prepare(`INSERT INTO marketplace_products (id, slug, name, summary, description, category, delivery, access_scope, status, pricing, price_cents, currency, features_json, created_at, updated_at)
    VALUES ('plugin-one', 'plugin-one', 'Plugin One', 'Great plugin', 'Desc', 'tools', 'hosted_service', 'organizer', 'available', 'one_time', 2500, 'USD', '[]', ?, ?)`)
    .run(initialIso, initialIso);
  commerce.bindOffer({ productId: 'plugin-one', publisherId: pub1.id, actor: 'admin' });
  db.prepare("INSERT INTO contributor_submissions (user_id, title, status) VALUES (2, 'Plugin One', 'published'), (3, 'Draft Plugin', 'submitted')").run();

  const conns = new Map([[2, { status: 'verified', mode: 'live', merchantId: UUID_1 }]]);
  const env = { OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS: JSON.stringify({ [UUID_1]: 'secret-1' }) };

  let lastRes = null;
  const json = (res, status, data) => { lastRes = { status, data }; res.status = status; res.data = data; };
  const adminActor = { id: 1, login: 'admin', nick: 'Owner', is_admin: 1 };
  const handler = createAdminCreatorsRoutes({
    db,
    billing,
    commerce,
    nervixPayConnections: { status: (uid) => conns.get(uid) || null },
    getSetting,
    json,
    requireAdmin: () => adminActor,
    readBody: async (req) => req.body || {},
    env,
    now: () => nowMs,
  });
  const setNow = (iso) => { nowMs = Date.parse(iso); };

  async function call(method, path, body = undefined) {
    lastRes = null;
    const req = { method, body };
    const res = {};
    const url = new URL(`http://127.0.0.1${path}`);
    const handled = await handler(req, res, url);
    return { handled, status: lastRes?.status ?? res.status, data: lastRes?.data ?? res.data };
  }

  return { db, call, commerce, pub1, pub2, env, settings, setNow };
}

test('diagnoseCreatorCheckout catches every blocker and confirms ready when satisfied', () => {
  const ready = diagnoseCreatorCheckout({
    user: { id: 2, banned: 0, deleted_at: null },
    membershipActive: true,
    publisher: { id: 'p1', status: 'approved', nervixpay_merchant_id: UUID_1 },
    balance: { available_cents: 2000 },
    connection: { status: 'verified', mode: 'live', merchantId: UUID_1 },
    offers: [{ product_status: 'available', pricing: 'one_time', currency: 'USD', price_cents: 2500 }],
    submissions: [{ status: 'published' }],
    autoCheckout: true,
    receiptMerchant: '',
    env: { OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS: JSON.stringify({ [UUID_1]: 'sec' }) },
  });
  assert.equal(ready.checkoutReady, true);
  assert.deepEqual(ready.blockers, []);

  const blocked = diagnoseCreatorCheckout({
    user: { id: 3, banned: 0, deleted_at: null },
    membershipActive: false,
    publisher: { id: 'p2', status: 'pending', nervixpay_merchant_id: UUID_1 },
    balance: { available_cents: 100 },
    connection: { status: 'pending', mode: 'sandbox', merchantId: UUID_2 },
    offers: [{ product_status: 'available', pricing: 'one_time', currency: 'USD', price_cents: 2500 }],
    submissions: [],
    autoCheckout: false,
    receiptMerchant: '',
    env: {},
  });
  assert.equal(blocked.checkoutReady, false);
  assert.ok(blocked.blockers.some((b) => b.includes('auto-checkout')));
  assert.ok(blocked.blockers.some((b) => b.includes('membership')));
  assert.ok(blocked.blockers.some((b) => b.includes('pending')));
  assert.ok(blocked.blockers.some((b) => b.includes('Low commission credits')));
});

test('admin creators directory filters and details work properly', async (t) => {
  const h = makeHarness(t);

  const list = await h.call('GET', '/api/admin/creators');
  assert.equal(list.status, 200);
  assert.equal(list.data.creators.length, 2);
  // Blocked Dev has pendingSubmission=1 so sorts first
  assert.equal(list.data.creators[0].userId, 3);
  assert.equal(list.data.creators[0].diagnostics.checkoutReady, false);
  assert.equal(list.data.creators[1].userId, 2);
  assert.equal(list.data.creators[1].diagnostics.checkoutReady, true);

  const blockedOnly = await h.call('GET', '/api/admin/creators?status=blocked');
  assert.equal(blockedOnly.data.creators.length, 1);
  assert.equal(blockedOnly.data.creators[0].userId, 3);

  const detail = await h.call('GET', '/api/admin/creators/2');
  assert.equal(detail.status, 200);
  assert.equal(detail.data.offers.length, 1);
  assert.equal(detail.data.submissions.length, 1);
  assert.equal(detail.data.commissionLedger.length, 1);

  const deferred = await h.call('POST', '/api/admin/creators', {});
  assert.equal(deferred.handled, false);
});

test('creator publisher merchant ID repair enforces awaiting_payment safeguard and offer revocation works', async (t) => {
  const h = makeHarness(t);

  // Repair Blocked Studio merchant ID & approve publisher
  const repaired = await h.call('POST', '/api/admin/creators/3/publisher', {
    displayName: 'Blocked Studio Fixed',
    nervixpayMerchantId: UUID_2,
    status: 'approved',
    reason: 'Corrected merchant UUID after onboarding',
  });
  assert.equal(repaired.status, 200);
  assert.equal(repaired.data.creator.publisher.nervixpay_merchant_id, UUID_2);
  assert.equal(repaired.data.creator.publisher.status, 'approved');

  // Reserve an awaiting_payment order on pub1 -> changing pub1's merchant ID must 409!
  h.commerce.reserveOrder({ buyerUserId: 4, productId: 'plugin-one', idempotencyKey: 'in-flight-order-1' });
  const locked = await h.call('POST', '/api/admin/creators/2/publisher', {
    nervixpayMerchantId: UUID_2,
    reason: 'Try changing merchant during awaiting_payment',
  });
  assert.equal(locked.status, 409);
  assert.equal(locked.data.code, 'merchant_locked_in_flight');

  // Creator membership grant/suspend works
  const mem = await h.call('POST', '/api/admin/creators/3/membership', { action: 'suspend', reason: 'Pause test' });
  assert.equal(mem.status, 200);
  assert.equal(mem.data.active, false);

  // Revoke creator offer cancels pending awaiting_payment orders and records event
  const revoked = await h.call('POST', '/api/admin/creators/2/offers/plugin-one/revoke', { reason: 'Superseded plugin' });
  assert.equal(revoked.status, 200);
  assert.equal(revoked.data.cancelled_orders, 1);
  assert.equal(h.db.prepare("SELECT status FROM marketplace_orders WHERE idempotency_key = 'in-flight-order-1'").get().status, 'cancelled');
  assert.ok(h.db.prepare("SELECT 1 FROM marketplace_commerce_events WHERE action = 'offer_revoked'").get());

  const audits = h.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('admin_creator_publisher','admin_creator_membership','admin_creator_offer_revoke')").get();
  assert.equal(audits.n, 3);
});

test('a sale counts in the month its payment was recorded, and a refund in its own month', async (t) => {
  const h = makeHarness(t, '2026-10-31T23:50:00.000Z');
  const months = async () => (await h.call('GET', '/api/admin/creators/2')).data.money.sales;
  const order = (key) => {
    const made = h.commerce.reserveOrder({ productId: 'plugin-one', buyerUserId: 4, idempotencyKey: key });
    const evidence = { providerOrderId: `provider-${key}`, merchantId: UUID_1, network: 'polygon', token: 'USDT', amountBaseUnits: '25000000' };
    h.commerce.bindPayment({ orderId: made.id, ...evidence, actor: 'system:test' });
    return { id: made.id, pay: (paidAt) => h.commerce.settleOrder({ ...evidence, paymentId: `payment-${key}`, paidAt, actor: 'system:test' }) };
  };
  const sale = order('order-one'), late = order('order-two');
  assert.deepEqual(await months(), []);

  h.setNow('2026-11-01T00:05:00.000Z');
  assert.equal(sale.pay('2026-11-01T00:04:00.000Z').order.status, 'paid');
  const [november] = await months();
  assert.equal(november.month, '2026-11');
  assert.equal(november.in + november.out, 2500);
  assert.equal((await months()).length, 1);

  h.setNow('2026-11-20T12:00:00.000Z'); // Too late for its quote: money to look at, never a sale.
  assert.equal(late.pay('2026-11-20T11:59:00.000Z').order.status, 'payment_review');
  h.setNow('2026-12-02T12:00:00.000Z');
  h.commerce.refundOrder({ orderId: late.id, refundReference: 'refund-late', actor: 'operator:1' });
  assert.deepEqual(await months(), [november]);

  h.commerce.refundOrder({ orderId: sale.id, refundReference: 'refund-sale', actor: 'operator:1' });
  assert.deepEqual(await months(), [{ month: '2026-12', in: -november.in, out: -november.out }, november]);
});
