// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAdminNervixPayRoutes, readNervixPayRuntimeConfig, readNervixPaySecretsStatus } from './admin-nervixpay.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { createOrganizerBillingRoutes } from './organizer-billing-routes.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createTenantSubdomains } from './tenant-subdomains.js';
import { ensureMarketplaceSchema } from './marketplace.js';
import { createMarketplaceCommerce } from './marketplace-commerce.js';
import { createManagementRoutes } from './management-routes.js';
import { createManagementPolicy } from './management-plugins.js';
import { createNervixPayConnections } from './nervixpay-connections.js';
import { startServer } from './test-helpers.js';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const FAKE_SECRET = 'SUPER_SECRET_NEVER_LEAK_TOKEN_VALUE';

function makeHarness(t) {
  let nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nick TEXT NOT NULL,
      email TEXT DEFAULT '', avatar TEXT DEFAULT '', country TEXT DEFAULT '',
      banned INTEGER DEFAULT 0, deleted_at TEXT,
      is_admin INTEGER DEFAULT 0, balance INTEGER DEFAULT 0, play_chips INTEGER DEFAULT 0
    );
    CREATE TABLE audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE tables (id TEXT PRIMARY KEY, owner_id INTEGER, private INTEGER DEFAULT 0, play_money INTEGER DEFAULT 0);
    CREATE TABLE tournaments (id TEXT PRIMARY KEY, owner_id INTEGER, private INTEGER DEFAULT 0, play_money INTEGER DEFAULT 0, status TEXT, start_at TEXT, entrants INTEGER DEFAULT 0);
    CREATE TABLE hands (id INTEGER PRIMARY KEY AUTOINCREMENT, table_id TEXT, created_at TEXT);
    CREATE TABLE organizer_chip_journals (id INTEGER PRIMARY KEY AUTOINCREMENT, organizer_id INTEGER, kind TEXT, created_at TEXT);
    CREATE TABLE club_entry_orders (
      id TEXT PRIMARY KEY, organizer_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
      fee_cents INTEGER NOT NULL, idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','settled','refund_required')),
      expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE club_entry_payments (
      order_id TEXT PRIMARY KEY, provider_order_id TEXT, transaction_id TEXT,
      network TEXT, token TEXT, amount_base_units TEXT, outcome TEXT, received_at TEXT
    );
    INSERT INTO users (id, login, nick, is_admin) VALUES
      (1, 'admin', 'Owner', 1),
      (2, 'org', 'Org', 0),
      (3, 'player', 'Player', 0);
  `);

  const settings = new Map();
  const getSetting = (k, fallback) => (settings.has(k) ? settings.get(k) : fallback);
  const setSetting = (k, v) => settings.set(k, v);

  const billing = createOrganizerBilling({ db, now: () => nowMs, mode: 'enforce' });
  ensureMarketplaceSchema(db);
  const commerce = createMarketplaceCommerce({ db, now: () => nowMs, membershipActive: () => true });
  const policy = createManagementPolicy({ db, commerce });
  const organizerClubs = createOrganizerClubs({ db, now: () => nowMs });
  createTenantSubdomains({ db, now: () => nowMs });
  const nervixPayConnections = createNervixPayConnections({ db, encryptionKey: FAKE_SECRET, now: () => nowMs });

  // Insert organizer membership + connection row with sensitive token/device cipher to verify redaction
  db.prepare("INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at) VALUES (2, 'organizer', 1, '2027-01-01T00:00:00.000Z')").run();
  db.prepare(`INSERT INTO nervixpay_user_connections (user_id, merchant_id, mode, status, attempt_id, token_cipher, device_cipher, created_at, updated_at)
    VALUES (2, ?, 'live', 'error', 'att-1', ?, ?, '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z')`).run(UUID_1, FAKE_SECRET, FAKE_SECRET);
  db.prepare(`INSERT INTO club_entry_orders (id, organizer_id, user_id, fee_cents, idempotency_key, status, created_at, updated_at)
    VALUES ('ceo-1', 2, 3, 500, 'k1', 'refund_required', '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z')`).run();
  db.prepare(`INSERT INTO club_entry_orders (id, organizer_id, user_id, fee_cents, idempotency_key, status, created_at, updated_at)
    VALUES ('ceo-2', 2, 3, 500, 'k2', 'refund_required', '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z')`).run();

  const env = {
    OPENPLAYERS_MARKETPLACE_AUTO_CHECKOUT: 'off',
    OPENPLAYERS_MARKETPLACE_WEBHOOK_SECRET: FAKE_SECRET,
    OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS: JSON.stringify({ [UUID_1]: FAKE_SECRET }),
    NERVIXPAY_CLUB_TOKEN: FAKE_SECRET,
    NERVIXPAY_CLUB_MERCHANT_ID: UUID_1,
    NERVIXPAY_CONNECTION_KEY: FAKE_SECRET,
  };

  let lastRes = null;
  const json = (res, status, data) => { lastRes = { status, data }; res.status = status; res.data = data; };
  const adminActor = { id: 1, login: 'admin', nick: 'Owner', is_admin: 1 };
  const handler = createAdminNervixPayRoutes({
    db,
    getSetting,
    setSetting,
    nervixPayConnections,
    marketplaceAutomation: { reconcileCreatorPayments: async () => 3 },
    clubProvider: { ready: async () => true },
    organizerClubs,
    reconcileClubEntries: async () => 2,
    billing,
    json,
    requireAdmin: () => adminActor,
    readBody: async (req) => req.body || {},
    env,
    now: () => nowMs,
  });

  const mgmtHandler = createManagementRoutes({
    db, commerce, policy, billing, json,
    requireUser: () => ({ id: 2, login: 'org', nick: 'Org' }),
    requireAdmin: () => adminActor,
    readBody: async (req) => req.body || {},
    autoCheckoutEnabled: () => readNervixPayRuntimeConfig(getSetting, env).marketplace_auto_checkout,
  });

  async function call(hFn, method, path, body = undefined) {
    lastRes = null;
    const req = { method, body };
    const res = {};
    const url = new URL(`http://127.0.0.1${path}`);
    const handled = await hFn(req, res, url);
    return { handled, status: lastRes?.status ?? res.status, data: lastRes?.data ?? res.data };
  }

  return { db, env, settings, getSetting, handler, mgmtHandler, call };
}

test('runtime config merges DB overrides over env fallbacks and overview never leaks secrets', async (t) => {
  const h = makeHarness(t);

  const secrets = readNervixPaySecretsStatus(h.env);
  assert.equal(secrets.connectionKeyConfigured, true);
  assert.equal(secrets.webhookSecretConfigured, true);
  assert.equal(secrets.merchantSecretsCount, 1);
  assert.equal(secrets.clubTokenConfigured, true);
  assert.ok(!JSON.stringify(secrets).includes(FAKE_SECRET));

  const ov = await h.call(h.handler, 'GET', '/api/admin/nervixpay/overview');
  assert.equal(ov.status, 200);
  const serialized = JSON.stringify(ov.data);
  assert.ok(!serialized.includes(FAKE_SECRET), 'Must never serialize raw secret keys or ciphers');
  assert.equal(ov.data.connections.length, 1);
  assert.equal(ov.data.orderCounts.clubRefundRequired, 2);

  // Validation rejects bad UUID and duplicate funding links
  const badUuid = await h.call(h.handler, 'POST', '/api/admin/nervixpay/settings', { nervixpay_marketplace_merchant_id: 'bad' });
  assert.equal(badUuid.status, 400);

  const dupLink = await h.call(h.handler, 'POST', '/api/admin/nervixpay/settings', {
    nervixpay_funding_link_2500: UUID_1,
    nervixpay_funding_link_1000: UUID_1,
  });
  assert.equal(dupLink.status, 400);

  // Valid update flips marketplace_auto_checkout and reflects dynamically in management-routes
  const saved = await h.call(h.handler, 'POST', '/api/admin/nervixpay/settings', {
    marketplace_auto_checkout: true,
    nervixpay_marketplace_merchant_id: UUID_2,
    nervixpay_default_network: 'base',
    nervixpay_default_token: 'USDC',
    nervixpay_manual_funding_enabled: true,
    nervixpay_funding_merchant: 'OpenPlayers Treasury',
    nervixpay_funding_account: 'Polygon',
    nervixpay_funding_link_2500: UUID_1,
    nervixpay_funding_link_1000: UUID_3,
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.runtimeConfig.marketplace_auto_checkout, true);
  assert.equal(saved.data.runtimeConfig.nervixpay_default_network, 'base');

  const mgmt = await h.call(h.mgmtHandler, 'GET', '/api/admin/marketplace/commerce');
  assert.equal(mgmt.status, 200);
  assert.equal(mgmt.data.checkout_enabled, true);
});

test('health, reconcile, disconnect, and club order refund_required resolutions work end-to-end', async (t) => {
  const h = makeHarness(t);

  const health = await h.call(h.handler, 'POST', '/api/admin/nervixpay/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.clubProviderReady, true);

  const rec = await h.call(h.handler, 'POST', '/api/admin/nervixpay/reconcile');
  assert.equal(rec.status, 200);
  assert.equal(rec.data.creatorSettled, 3);
  assert.equal(rec.data.clubSettled, 2);

  const disc = await h.call(h.handler, 'POST', '/api/admin/nervixpay/connections/2/disconnect', { reason: 'Token corrupted' });
  assert.equal(disc.status, 200);
  assert.equal(h.db.prepare('SELECT status FROM nervixpay_user_connections WHERE user_id = 2').get().status, 'disabled');

  // Resolve club entry order ceo-1 as mark_refunded
  const r1 = await h.call(h.handler, 'POST', '/api/admin/nervixpay/club-orders/ceo-1/resolve-review', {
    resolution: 'mark_refunded',
    reference: 'tx-refund-99',
    reason: 'Manual USDC refund verified on chain',
  });
  assert.equal(r1.status, 200);
  // Resolving same order again conflicts
  const dupR1 = await h.call(h.handler, 'POST', '/api/admin/nervixpay/club-orders/ceo-1/resolve-review', {
    resolution: 'mark_refunded',
    reference: 'tx-refund-100',
    reason: 'Duplicate attempt',
  });
  assert.equal(dupR1.status, 409);

  // Resolve club entry order ceo-2 as approve_membership
  const r2 = await h.call(h.handler, 'POST', '/api/admin/nervixpay/club-orders/ceo-2/resolve-review', {
    resolution: 'approve_membership',
    reference: 'tx-late-confirm-2',
    reason: 'Verified delayed webhook confirmation',
  });
  assert.equal(r2.status, 200);
  assert.equal(h.db.prepare("SELECT status FROM club_entry_orders WHERE id = 'ceo-2'").get().status, 'settled');
  assert.equal(h.db.prepare("SELECT status FROM organizer_club_members WHERE organizer_id = 2 AND user_id = 3").get().status, 'approved');
});

test('live billing endpoint preserves checkout_enabled=false while honoring manual_funding DB overrides', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce' } });
  try {
    const admin = await srv.login('admin', 'admin123');
    const initial = await srv.get('/api/marketplace/billing');
    assert.equal(initial.status, 200);
    assert.equal(initial.data.checkout_enabled, false);
    assert.deepEqual(initial.data.manual_funding, { enabled: false, links: [] });

    const setRes = await srv.post('/api/admin/nervixpay/settings', {
      token: admin,
      body: {
        nervixpay_manual_funding_enabled: true,
        nervixpay_funding_merchant: 'Live Merchant',
        nervixpay_funding_account: 'Polygon',
        nervixpay_funding_link_2500: UUID_1,
        nervixpay_funding_link_1000: UUID_2,
      },
    });
    assert.equal(setRes.status, 200);

    const updated = await srv.get('/api/marketplace/billing');
    assert.equal(updated.status, 200);
    assert.equal(updated.data.checkout_enabled, false);
    assert.equal(updated.data.manual_funding.enabled, true);
    assert.equal(updated.data.manual_funding.links.length, 2);
  } finally {
    await srv.stop();
  }
});
