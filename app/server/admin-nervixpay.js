// SPDX-License-Identifier: AGPL-3.0-only
// Super Admin NervixPay Merchant & Marketplace Operations Console.
// Stores only non-secret runtime settings in SQLite; never reads or exposes secret keys/tokens.
import { clubRefundAmounts, ensureClubEntryRefunds, refundClubEntry } from './club-entry-refund.js';
import { unmatchedPayments } from './marketplace-unmatched-payments.js';
import { ensureClubPaymentReviews, receivedCents, resolveClubPaymentReview } from './club-payment-review.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NETWORKS = new Set(['polygon', 'bnb', 'base', 'arbitrum']);
const TOKENS = new Set(['USDC', 'USDT']);

export const NERVIXPAY_SETTING_KEYS = Object.freeze([
  'marketplace_auto_checkout',
  'nervixpay_marketplace_merchant_id',
  'nervixpay_receipt_merchant',
  'nervixpay_default_network',
  'nervixpay_default_token',
  'nervixpay_manual_funding_enabled',
  'nervixpay_funding_merchant',
  'nervixpay_funding_account',
  'nervixpay_funding_link_900',
  'nervixpay_funding_link_1000',
]);

function fail(message, status = 400, code = 'admin_nervixpay_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

function read(getSetting, key, fallback) {
  return typeof getSetting === 'function' ? getSetting(key, fallback) : fallback;
}

function optUuid(value, label) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const clean = value.trim();
  if (!clean) return '';
  if (!UUID_RE.test(clean)) fail(`${label} must be a valid UUID.`);
  return clean;
}

function optText(value, label, max = 160) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') fail(`${label} must be text.`);
  const clean = value.trim();
  if (clean.length > max || /[\u0000-\u001f]/.test(clean)) fail(`${label} must be at most ${max} characters.`);
  return clean;
}

function reqReason(value, label = 'Reason', min = 3, max = 500) {
  if (typeof value !== 'string') fail(`${label} is required.`);
  const clean = value.trim();
  if (clean.length < min || clean.length > max || /[\u0000-\u001f]/.test(clean)) {
    fail(`${label} must be ${min} to ${max} characters.`);
  }
  return clean;
}

function safeAll(db, sql, ...params) {
  try { return db.prepare(sql).all(...params); } catch { return []; }
}

function safeGet(db, sql, ...params) {
  try { return db.prepare(sql).get(...params); } catch { return null; }
}

function ensureResolutionTable(db) {
  ensureClubEntryRefunds(db);
  ensureClubPaymentReviews(db);
  db.exec(`CREATE TABLE IF NOT EXISTS club_entry_order_resolutions (
    order_id TEXT PRIMARY KEY,
    resolution TEXT NOT NULL CHECK(resolution IN ('mark_refunded', 'approve_membership')),
    reference TEXT NOT NULL,
    reason TEXT NOT NULL,
    actor TEXT NOT NULL,
    resolved_at TEXT NOT NULL
  )`);
}

/** Non-secret runtime NervixPay configuration (DB settings override env fallbacks). */
export function readNervixPayRuntimeConfig(getSetting, env = process.env) {
  const autoEnv = (env.OPENPLAYERS_MARKETPLACE_AUTO_CHECKOUT || env.GGPOKER_MARKETPLACE_AUTO_CHECKOUT) === 'on';
  const merchantEnv = (env.NERVIXPAY_CLUB_MERCHANT_ID || env.OPENPLAYERS_MARKETPLACE_RECEIPT_MERCHANT || '').trim();
  const receiptEnv = (env.OPENPLAYERS_MARKETPLACE_RECEIPT_MERCHANT || '').trim();
  const manualEnv = env.GGPOKER_NERVIXPAY_MANUAL_FUNDING === 'on';
  const fundingMerchantEnv = (env.GGPOKER_FUNDING_MERCHANT || '').trim();
  const fundingAccountEnv = (env.GGPOKER_FUNDING_ACCOUNT || '').trim();
  const link900Env = (env.GGPOKER_FUNDING_LINK_900 || '').trim();
  const link1000Env = (env.GGPOKER_FUNDING_LINK_1000 || '').trim();

  const rawNet = String(read(getSetting, 'nervixpay_default_network', 'polygon') || 'polygon').toLowerCase();
  const rawTok = String(read(getSetting, 'nervixpay_default_token', 'USDC') || 'USDC').toUpperCase();

  return {
    marketplace_auto_checkout: Boolean(read(getSetting, 'marketplace_auto_checkout', autoEnv)),
    nervixpay_marketplace_merchant_id: String(read(getSetting, 'nervixpay_marketplace_merchant_id', merchantEnv) || ''),
    nervixpay_receipt_merchant: String(read(getSetting, 'nervixpay_receipt_merchant', receiptEnv) || ''),
    nervixpay_default_network: NETWORKS.has(rawNet) ? rawNet : 'polygon',
    nervixpay_default_token: TOKENS.has(rawTok) ? rawTok : 'USDC',
    nervixpay_manual_funding_enabled: Boolean(read(getSetting, 'nervixpay_manual_funding_enabled', manualEnv)),
    nervixpay_funding_merchant: String(read(getSetting, 'nervixpay_funding_merchant', fundingMerchantEnv) || ''),
    nervixpay_funding_account: String(read(getSetting, 'nervixpay_funding_account', fundingAccountEnv) || ''),
    nervixpay_funding_link_900: String(read(getSetting, 'nervixpay_funding_link_900', link900Env) || ''),
    nervixpay_funding_link_1000: String(read(getSetting, 'nervixpay_funding_link_1000', link1000Env) || ''),
  };
}

/** Secret presence booleans only (never leaks secret values). */
export function readNervixPaySecretsStatus(env = process.env) {
  let merchantSecretsCount = 0;
  try {
    const parsed = JSON.parse(env.OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS || '{}');
    if (parsed && typeof parsed === 'object') {
      merchantSecretsCount = Object.values(parsed).filter((v) => typeof v === 'string' && v.trim()).length;
    }
  } catch { /* invalid JSON reports 0 */ }
  let organizerLegacyCount = 0;
  try {
    const parsed = JSON.parse(env.ORGANIZER_NERVIXPAY_CONNECTIONS || '{}');
    if (parsed && typeof parsed === 'object') {
      organizerLegacyCount = Object.keys(parsed).length;
    }
  } catch { /* ignore */ }
  return {
    connectionKeyConfigured: typeof env.NERVIXPAY_CONNECTION_KEY === 'string' && env.NERVIXPAY_CONNECTION_KEY.trim().length > 0,
    webhookSecretConfigured: Boolean((env.OPENPLAYERS_MARKETPLACE_WEBHOOK_SECRET || env.GGPOKER_MARKETPLACE_WEBHOOK_SECRET || '').trim()),
    merchantSecretsCount,
    clubTokenConfigured: Boolean((env.NERVIXPAY_CLUB_TOKEN || '').trim()),
    clubMerchantConfigured: Boolean((env.NERVIXPAY_CLUB_MERCHANT_ID || '').trim()),
    clubEntryPublisherId: (env.DANGG_CLUB_ENTRY_PUBLISHER_ID || '').trim() || null,
    organizerLegacyCount,
  };
}

export function createAdminNervixPayRoutes({
  db,
  getSetting,
  setSetting,
  nervixPayConnections,
  marketplaceAutomation,
  clubProvider,
  organizerClubs,
  reconcileClubEntries,
  billing,
  json,
  requireAdmin,
  readBody,
  env = process.env,
  now = Date.now,
}) {
  ensureResolutionTable(db);

  return async function handleAdminNervixPay(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith('/api/admin/nervixpay')) return false;
    const actor = requireAdmin(req, res);
    if (!actor) return true;

    try {
      if (p === '/api/admin/nervixpay/overview' && req.method === 'GET') {
        const runtimeConfig = readNervixPayRuntimeConfig(getSetting, env);
        const secretsStatus = readNervixPaySecretsStatus(env);
        const rawConns = safeAll(db, `
          SELECT c.user_id, c.merchant_id, c.mode, c.status, c.user_code, c.verification_uri,
                 c.device_expires_at, c.credential_id, c.credential_expires_at, c.scopes_json,
                 c.last_error, c.created_at, c.updated_at,
                 u.login, u.nick, u.banned,
                 p.id AS publisher_id, p.display_name AS publisher_name, p.status AS publisher_status,
                 (SELECT COUNT(*) FROM nervixpay_revocations r WHERE r.user_id = c.user_id) AS pending_revocations
          FROM nervixpay_user_connections c
          LEFT JOIN users u ON u.id = c.user_id
          LEFT JOIN marketplace_publishers p ON p.owner_user_id = c.user_id
          ORDER BY c.updated_at DESC
          LIMIT 200
        `);
        const connections = rawConns.map((row) => {
          const expired = row.status === 'verified' && row.credential_expires_at && Date.parse(row.credential_expires_at) <= now();
          let roles = [];
          if (billing) {
            try {
              const acc = billing.account(row.user_id);
              if (acc?.memberships?.organizer?.active) roles.push('organizer');
              if (acc?.memberships?.contributor?.active) roles.push('creator');
            } catch { /* ignore */ }
          }
          let scopes = [];
          try { scopes = row.scopes_json ? JSON.parse(row.scopes_json) : []; } catch { scopes = []; }
          return {
            user_id: row.user_id,
            login: row.login || null,
            nick: row.nick || null,
            banned: Boolean(row.banned),
            roles,
            publisher_id: row.publisher_id || null,
            publisher_name: row.publisher_name || null,
            publisher_status: row.publisher_status || null,
            merchant_id: row.merchant_id || null,
            mode: row.mode || null,
            status: expired ? 'expired' : row.status,
            credential_id: row.credential_id || null,
            credential_expires_at: row.credential_expires_at || null,
            device_expires_at: row.device_expires_at || null,
            scopes,
            last_error: expired ? 'Credential expired; reconnect NervixPay.' : (row.last_error || null),
            pending_revocations: Number(row.pending_revocations || 0),
            updated_at: row.updated_at,
          };
        });

        const bindings = new Map(safeAll(db, 'SELECT * FROM marketplace_payment_bindings').map((b) => [b.order_id, b]));
        const payments = new Map(safeAll(db, 'SELECT * FROM marketplace_payments').map((pm) => [pm.order_id, pm]));
        const marketplaceOrders = safeAll(db, `
          SELECT o.*, u.login AS buyer_login, u.nick AS buyer_nick,
                 pr.name AS product_name, pub.display_name AS publisher_name
          FROM marketplace_orders o
          LEFT JOIN users u ON u.id = o.buyer_user_id
          LEFT JOIN marketplace_products pr ON pr.id = o.product_id
          LEFT JOIN marketplace_publishers pub ON pub.id = o.publisher_id
          ORDER BY o.created_at DESC
          LIMIT 50
        `).map((o) => ({
          ...o,
          payment_binding: bindings.get(o.id) || null,
          payment: payments.get(o.id) || null,
        }));

        const search = String(url.searchParams.get('club_search') || '').trim().slice(0, 160).toLowerCase();
        const coupons = new Map(safeAll(db, 'SELECT source_order, issued_cents, remaining_cents FROM club_coupons').map((c) => [c.source_order, c]));
        const clubEntryOrders = safeAll(db, `
          SELECT o.*, bu.login AS buyer_login, bu.nick AS buyer_nick,
                 ou.login AS organizer_login, ou.nick AS organizer_nick,
                 cp.name AS club_name,
                 pay.provider_order_id, pay.transaction_id, pay.network, pay.token,
                 pay.amount_base_units, pay.outcome, pay.received_at,
                 res.resolution AS admin_resolution, res.reference AS admin_resolution_ref,
                 res.reason AS admin_resolution_reason, res.actor AS admin_resolution_actor,
                 res.resolved_at AS admin_resolved_at,
                 rf.amount_cents AS refund_cents, rf.reference AS refund_ref, rf.reason AS refund_reason, rf.actor AS refund_actor,
                 rf.fee_credit_spent_cents AS refund_fee_credit_spent_cents, rf.created_at AS refunded_at,
                 rf.overpaid_cents AS refund_overpaid_cents, rf.membership_removed AS refund_membership_removed,
                 rf.bonus_chips_kept AS refund_bonus_chips_kept
          FROM club_entry_orders o
          LEFT JOIN users bu ON bu.id = o.user_id
          LEFT JOIN users ou ON ou.id = o.organizer_id
          LEFT JOIN organizer_club_profiles cp ON cp.owner_id = o.organizer_id
          LEFT JOIN club_entry_payments pay ON pay.order_id = o.id
          LEFT JOIN club_entry_order_resolutions res ON res.order_id = o.id
          LEFT JOIN club_entry_refunds rf ON rf.order_id = o.id
          WHERE ? = '' OR instr(lower(o.id || ' ' || COALESCE(bu.login, '') || ' ' || COALESCE(bu.nick, '') || ' ' || COALESCE(pay.transaction_id, '')), ?) > 0
          ORDER BY o.created_at DESC
          LIMIT 50
        `, search, search).map((o) => ({
          ...o,
          refund_due_cents: o.transaction_id ? clubRefundAmounts(o, o, coupons.get(o.id)).dueCents : 0,
          refundable: o.status === 'settled' && !!o.transaction_id && o.network !== 'internal' && !o.refunded_at,
          effective_status: o.admin_resolution === 'mark_refunded' || o.refunded_at
            ? 'refunded'
            : (o.status === 'pending' && o.expires_at && Date.parse(o.expires_at) <= now() ? 'expired' : o.status),
        }));

        // Every open review is listed; closed ones are kept as recent history. The order table exists only once a
        // club takes online entries; without it there is nothing to review.
        const hasClubOrders = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'club_entry_orders'").get();
        const clubPaymentReviews = !hasClubOrders ? [] : db.prepare(`
          SELECT r.*, o.user_id, o.organizer_id, o.fee_cents, bu.login AS buyer_login, bu.nick AS buyer_nick, cp.name AS club_name
          FROM club_payment_reviews r
          LEFT JOIN club_entry_orders o ON o.id = r.order_id
          LEFT JOIN users bu ON bu.id = o.user_id
          LEFT JOIN organizer_club_profiles cp ON cp.owner_id = o.organizer_id
          WHERE r.resolved_at IS NULL OR r.provider_order_id IN (SELECT provider_order_id FROM club_payment_reviews WHERE resolved_at IS NOT NULL ORDER BY resolved_at DESC LIMIT 20)
          ORDER BY r.resolved_at IS NOT NULL, r.found_at DESC
        `).all().map((r) => ({ ...r, received_cents: receivedCents(r) }));

        const webhookReceipts = safeAll(db, 'SELECT * FROM marketplace_webhook_receipts ORDER BY processed_at DESC LIMIT 50');
        const commerceEvents = safeAll(db, 'SELECT * FROM marketplace_commerce_events ORDER BY id DESC LIMIT 50');

        const mktReviewCount = Number(safeGet(db, "SELECT COUNT(*) AS n FROM marketplace_orders WHERE status = 'payment_review'")?.n || 0);
        const mktAwaitingCount = Number(safeGet(db, "SELECT COUNT(*) AS n FROM marketplace_orders WHERE status = 'awaiting_payment'")?.n || 0);
        const clubReviewCount = Number(safeGet(db, `
          SELECT COUNT(*) AS n FROM club_entry_orders o
          LEFT JOIN club_entry_order_resolutions r ON r.order_id = o.id
          WHERE o.status = 'refund_required' AND r.order_id IS NULL
        `)?.n || 0);
        const clubPendingCount = Number(safeGet(db, "SELECT COUNT(*) AS n FROM club_entry_orders WHERE status = 'pending' AND (expires_at IS NULL OR expires_at > ?)", new Date(now()).toISOString())?.n || 0);

        json(res, 200, {
          runtimeConfig,
          secretsStatus,
          connections,
          marketplaceOrders,
          clubEntryOrders,
          clubPaymentReviews,
          unmatchedMarketplacePayments: unmatchedPayments(db),
          webhookReceipts,
          commerceEvents,
          orderCounts: {
            marketplacePaymentReview: mktReviewCount,
            marketplaceAwaitingPayment: mktAwaitingCount,
            clubRefundRequired: clubReviewCount,
            clubPending: clubPendingCount,
            clubPaymentReview: clubPaymentReviews.filter((r) => !r.resolved_at).length,
          },
          adminConnection: nervixPayConnections ? nervixPayConnections.status(actor.id) : null,
        });
        return true;
      }

      if (p === '/api/admin/nervixpay/settings' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Settings must be an object.');
        const unknown = Object.keys(body).filter((k) => !NERVIXPAY_SETTING_KEYS.includes(k));
        if (unknown.length) fail(`Unexpected setting field: ${unknown[0]}`);

        const current = readNervixPayRuntimeConfig(getSetting, env);
        const next = { ...current };

        if ('marketplace_auto_checkout' in body) {
          if (typeof body.marketplace_auto_checkout !== 'boolean') fail('marketplace_auto_checkout must be true or false.');
          next.marketplace_auto_checkout = body.marketplace_auto_checkout;
        }
        if ('nervixpay_marketplace_merchant_id' in body) {
          next.nervixpay_marketplace_merchant_id = optUuid(body.nervixpay_marketplace_merchant_id, 'Marketplace Merchant ID');
        }
        if ('nervixpay_receipt_merchant' in body) {
          next.nervixpay_receipt_merchant = optUuid(body.nervixpay_receipt_merchant, 'Receipt Merchant ID');
        }
        if ('nervixpay_default_network' in body) {
          const net = String(body.nervixpay_default_network || '').trim().toLowerCase();
          if (!NETWORKS.has(net)) fail('Default network must be polygon, bnb, base, or arbitrum.');
          next.nervixpay_default_network = net;
        }
        if ('nervixpay_default_token' in body) {
          const tok = String(body.nervixpay_default_token || '').trim().toUpperCase();
          if (!TOKENS.has(tok)) fail('Default token must be USDC or USDT.');
          next.nervixpay_default_token = tok;
        }
        if ('nervixpay_manual_funding_enabled' in body) {
          if (typeof body.nervixpay_manual_funding_enabled !== 'boolean') fail('nervixpay_manual_funding_enabled must be true or false.');
          next.nervixpay_manual_funding_enabled = body.nervixpay_manual_funding_enabled;
        }
        if ('nervixpay_funding_merchant' in body) {
          next.nervixpay_funding_merchant = optText(body.nervixpay_funding_merchant, 'Funding merchant label', 160);
        }
        if ('nervixpay_funding_account' in body) {
          next.nervixpay_funding_account = optText(body.nervixpay_funding_account, 'Settlement account label', 160);
        }
        if ('nervixpay_funding_link_900' in body) {
          next.nervixpay_funding_link_900 = optUuid(body.nervixpay_funding_link_900, '$9 funding link ID');
        }
        if ('nervixpay_funding_link_1000' in body) {
          next.nervixpay_funding_link_1000 = optUuid(body.nervixpay_funding_link_1000, '$10 funding link ID');
        }

        if (next.nervixpay_funding_link_900 && next.nervixpay_funding_link_1000
          && next.nervixpay_funding_link_900.toLowerCase() === next.nervixpay_funding_link_1000.toLowerCase()) {
          fail('$9 and $10 funding link IDs must be distinct.');
        }

        for (const k of NERVIXPAY_SETTING_KEYS) {
          if (k in body) setSetting(k, next[k]);
        }
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_nervixpay_settings', JSON.stringify(next));

        json(res, 200, { ok: true, runtimeConfig: readNervixPayRuntimeConfig(getSetting, env) });
        return true;
      }

      if (p === '/api/admin/nervixpay/health' && req.method === 'POST') {
        const started = now();
        let clubProviderReady = false;
        let clubProviderError = null;
        if (clubProvider) {
          try { clubProviderReady = Boolean(await clubProvider.ready()); }
          catch (err) { clubProviderError = err?.message || 'Probe failed'; }
        }
        const adminConnection = nervixPayConnections ? nervixPayConnections.status(actor.id) : null;
        const runtimeConfig = readNervixPayRuntimeConfig(getSetting, env);
        json(res, 200, {
          ok: true,
          checkedAt: new Date(now()).toISOString(),
          latencyMs: Math.max(0, now() - started),
          clubProviderReady,
          clubProviderError,
          adminConnection,
          autoCheckoutEnabled: runtimeConfig.marketplace_auto_checkout,
        });
        return true;
      }

      if (p === '/api/admin/nervixpay/reconcile' && req.method === 'POST') {
        let creatorSettled = 0;
        let clubSettled = 0;
        let creatorError = null;
        let clubError = null;
        if (marketplaceAutomation?.reconcileCreatorPayments) {
          try { creatorSettled = Number(await marketplaceAutomation.reconcileCreatorPayments()) || 0; }
          catch (err) { creatorError = err?.message || 'Creator reconciliation failed'; }
        }
        if (typeof reconcileClubEntries === 'function') {
          try { clubSettled = Number(await reconcileClubEntries()) || 0; }
          catch (err) { clubError = err?.message || 'Club entry reconciliation failed'; }
        }
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_nervixpay_reconcile', JSON.stringify({ creatorSettled, clubSettled, creatorError, clubError }));
        json(res, 200, {
          ok: !creatorError && !clubError,
          checkedAt: new Date(now()).toISOString(),
          creatorSettled,
          clubSettled,
          creatorError,
          clubError,
        });
        return true;
      }

      const disconnectMatch = p.match(/^\/api\/admin\/nervixpay\/connections\/(\d+)\/disconnect$/);
      if (disconnectMatch && req.method === 'POST') {
        const targetUserId = Number(disconnectMatch[1]);
        if (!Number.isSafeInteger(targetUserId) || targetUserId < 1) fail('Invalid user ID.');
        const body = await readBody(req);
        const reason = reqReason(body?.reason, 'Reason');
        if (!nervixPayConnections) fail('NervixPay connections service unavailable.', 503);
        const connection = await nervixPayConnections.disconnect(targetUserId);
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_nervixpay_disconnect', JSON.stringify({ targetUserId, reason }));
        json(res, 200, { ok: true, connection });
        return true;
      }

      const clubRefundMatch = p.match(/^\/api\/admin\/nervixpay\/club-orders\/([^/]+)\/refund$/);
      if (clubRefundMatch && req.method === 'POST') {
        const orderId = decodeURIComponent(clubRefundMatch[1]);
        if (!orderId || orderId.length > 80) fail('Invalid order ID.');
        const body = await readBody(req);
        if (body?.sent !== true) fail('Send the money first, then confirm it here.');
        const refund = refundClubEntry({
          db, clubs: organizerClubs, billing, orderId, amountCents: body.amountCents, actor: actor.login, now,
          reference: reqReason(body.reference, 'Refund transaction', 3, 160), reason: reqReason(body.reason, 'Reason', 3, 500),
        });
        json(res, 200, { ok: true, refund });
        return true;
      }

      const paymentReviewMatch = p.match(/^\/api\/admin\/nervixpay\/club-payments\/([0-9a-f-]{36})\/resolve$/i);
      if (paymentReviewMatch && req.method === 'POST') {
        const body = await readBody(req);
        const refunded = body?.resolution === 'refunded';
        if (refunded && body.sent !== true) fail('Send the money first, then confirm it here.');
        const review = resolveClubPaymentReview({
          db, paymentId: paymentReviewMatch[1], resolution: body?.resolution, actor: actor.login, now,
          reference: refunded ? reqReason(body.reference, 'Refund transaction', 3, 160) : null, reason: reqReason(body?.reason, 'Reason', 3, 500),
        });
        json(res, 200, { ok: true, review });
        return true;
      }

      const clubResolveMatch = p.match(/^\/api\/admin\/nervixpay\/club-orders\/([^/]+)\/resolve-review$/);
      if (clubResolveMatch && req.method === 'POST') {
        const orderId = decodeURIComponent(clubResolveMatch[1]);
        if (!orderId || orderId.length > 80) fail('Invalid order ID.');
        const body = await readBody(req);
        const resolution = body?.resolution;
        if (!['mark_refunded', 'approve_membership'].includes(resolution)) {
          fail('Resolution must be mark_refunded or approve_membership.');
        }
        const reference = reqReason(body?.reference, 'External reference', 3, 160);
        const reason = reqReason(body?.reason, 'Reason', 3, 500);

        const ownTx = !db.isTransaction;
        if (ownTx) db.exec('BEGIN IMMEDIATE');
        try {
          const order = safeGet(db, 'SELECT * FROM club_entry_orders WHERE id = ?', orderId);
          if (!order) fail('Club entry order not found.', 404);
          if (order.status !== 'refund_required') fail('Only refund_required club entry orders can be resolved here.', 409);
          const existingRes = safeGet(db, 'SELECT * FROM club_entry_order_resolutions WHERE order_id = ?', orderId);
          if (existingRes) fail('This club entry order was already resolved.', 409);

          if (resolution === 'mark_refunded' && (db.prepare('SELECT 1 FROM club_entry_refunds WHERE reference = ?').get(reference)
            || db.prepare('SELECT 1 FROM club_payment_reviews WHERE reference = ?').get(reference))) fail('That refund transaction is already recorded for another order.', 409);

          const ts = new Date(now()).toISOString();
          if (resolution === 'approve_membership') {
            if (!organizerClubs?.approvePaid) fail('Club service unavailable.', 503);
            organizerClubs.approvePaid({ organizerId: order.organizer_id, userId: order.user_id, at: ts });
            db.prepare("UPDATE club_entry_orders SET status = 'settled', updated_at = ? WHERE id = ?").run(ts, orderId);
          }
          db.prepare(`INSERT INTO club_entry_order_resolutions (order_id, resolution, reference, reason, actor, resolved_at)
            VALUES (?, ?, ?, ?, ?, ?)`).run(orderId, resolution, reference, reason, actor.login, ts);
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_club_order_review_resolved', JSON.stringify({ orderId, resolution, reference, reason }));
          if (ownTx) db.exec('COMMIT');
        } catch (err) {
          if (ownTx) db.exec('ROLLBACK');
          throw err;
        }
        json(res, 200, { ok: true, orderId, resolution });
        return true;
      }

      return false;
    } catch (error) {
      if (!error.status) throw error;
      json(res, error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) });
      return true;
    }
  };
}
