// SPDX-License-Identifier: AGPL-3.0-only
// Super Admin Creators & Publishers Support routes.
// Manages creator memberships, publisher review/NervixPay Merchant ID repair, offers & checkout diagnostics.
import { marketplaceCommissionCents } from './marketplace-commerce.js';
import { readNervixPayRuntimeConfig } from './admin-nervixpay.js';
import { ensureClubEntryRefunds } from './club-entry-refund.js';
import { CONTRIBUTOR_PLUGINS } from './contributor-plugins.js';
import { ownerCovered } from './owner-waiver.js';
import { creatorHealth, moneyByMonth, versionsByPlugin } from './partner-health.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(message, status = 400, code = 'admin_creators_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

function safeAll(db, sql, ...params) {
  try { return db.prepare(sql).all(...params); } catch { return []; }
}

function safeGet(db, sql, ...params) {
  try { return db.prepare(sql).get(...params); } catch { return null; }
}

function reqReason(value, min = 3, max = 500) {
  if (typeof value !== 'string') fail('Reason is required.');
  const clean = value.trim();
  if (clean.length < min || clean.length > max || /[\u0000-\u001f]/.test(clean)) {
    fail(`Reason must be ${min} to ${max} characters.`);
  }
  return clean;
}

function hasMerchantSecretConfigured(merchantId, env = process.env) {
  if (!merchantId) return false;
  try {
    const keys = JSON.parse(env.OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS || '{}');
    return Object.hasOwn(keys, merchantId) && typeof keys[merchantId] === 'string' && keys[merchantId].trim().length > 0;
  } catch {
    return false;
  }
}

export function diagnoseCreatorCheckout({
  user,
  membershipActive,
  publisher,
  balance,
  connection,
  offers = [],
  submissions = [],
  autoCheckout,
  receiptMerchant,
  env = process.env,
}) {
  const blockers = [];
  if (!autoCheckout) blockers.push('Global marketplace auto-checkout is turned off (enable in NervixPay tab).');
  if (!user || user.banned || user.deleted_at) blockers.push('Creator account is banned or deleted.');
  if (!membershipActive) blockers.push('Creator membership is inactive or expired.');
  if (!publisher) {
    blockers.push('Publisher profile is not registered yet.');
  } else {
    if (publisher.status !== 'approved') blockers.push(`Publisher status is "${publisher.status}" (must be approved).`);
    if (!UUID_RE.test(publisher.nervixpay_merchant_id || '')) {
      blockers.push('Publisher NervixPay Merchant ID is missing or not a valid UUID.');
    } else {
      const hasSecret = hasMerchantSecretConfigured(publisher.nervixpay_merchant_id, env);
      const matchesReceipt = Boolean(receiptMerchant && receiptMerchant === publisher.nervixpay_merchant_id);
      if (!hasSecret && !matchesReceipt) {
        blockers.push('No webhook secret or receipt-reconciliation match configured for this publisher merchant ID.');
      }
    }
  }

  if (!connection || connection.status !== 'verified') {
    blockers.push(`Creator NervixPay device connection is "${connection?.status || 'unconfigured'}" (must be verified live).`);
  } else {
    if (connection.mode !== 'live') blockers.push(`Creator NervixPay connection mode is "${connection.mode}" (must be live).`);
    if (publisher?.nervixpay_merchant_id && connection.merchantId !== publisher.nervixpay_merchant_id) {
      blockers.push('Connected NervixPay merchant ID does not match publisher merchant ID.');
    }
  }

  const publishedPriced = offers.filter((o) =>
    o.product_status === 'available'
    && o.pricing === 'one_time'
    && o.currency === 'USD'
    && Number(o.price_cents) > 0);
  if (!publishedPriced.length) {
    if (!submissions.some((s) => s.status === 'published')) {
      blockers.push('No published plugin submission yet.');
    } else {
      blockers.push('No linked available one-time USD offer.');
    }
  } else {
    const avail = Number(balance?.available_cents ?? 0);
    const minReq = Math.min(...publishedPriced.map((o) => marketplaceCommissionCents(Number(o.price_cents))));
    if (avail < minReq) {
      blockers.push(`Low commission credits: ${avail}¢ available, need at least ${minReq}¢ (20% reserve).`);
    }
  }

  return { checkoutReady: blockers.length === 0, blockers };
}

export function createAdminCreatorsRoutes({
  db,
  billing,
  commerce,
  nervixPayConnections,
  getSetting,
  json,
  requireAdmin,
  readBody,
  env = process.env,
  now = Date.now,
}) {
  ensureClubEntryRefunds(db);
  function listCreatorIds() {
    const ids = new Set();
    for (const r of safeAll(db, "SELECT user_id AS id FROM organizer_billing_memberships WHERE role = 'contributor'")) ids.add(Number(r.id));
    for (const r of safeAll(db, 'SELECT owner_user_id AS id FROM marketplace_publishers')) ids.add(Number(r.id));
    for (const r of safeAll(db, 'SELECT user_id AS id FROM contributor_submissions')) ids.add(Number(r.id));
    return [...ids].filter((id) => Number.isSafeInteger(id) && id > 0);
  }

  function summarizeCreator(id) {
    const user = safeGet(db, 'SELECT id, login, nick, email, avatar, banned, chat_muted, created_at, deleted_at FROM users WHERE id = ?', id);
    if (!user || user.deleted_at) return null;

    const membershipRow = safeGet(db, "SELECT active, expires_at FROM organizer_billing_memberships WHERE user_id = ? AND role = 'contributor'", id);
    const membershipActive = Boolean(membershipRow && membershipRow.active === 1 && Date.parse(membershipRow.expires_at) > now());
    const publisher = safeGet(db, 'SELECT * FROM marketplace_publishers WHERE owner_user_id = ?', id);
    const balance = publisher && commerce ? (() => { try { return commerce.balance(publisher.id); } catch { return null; } })() : null;
    const connection = nervixPayConnections ? (() => { try { return nervixPayConnections.status(id); } catch { return null; } })() : null;

    const offers = publisher ? safeAll(db, `
      SELECT o.product_id, o.publisher_id, o.created_at AS linked_at,
             p.name AS product_name, p.status AS product_status, p.pricing, p.price_cents, p.currency,
             a.availability_state, a.required_commission_cents, a.available_cents
      FROM marketplace_commerce_offers o
      LEFT JOIN marketplace_products p ON p.id = o.product_id
      LEFT JOIN marketplace_offer_availability a ON a.product_id = o.product_id
      WHERE o.publisher_id = ?
      ORDER BY o.product_id
    `, publisher.id) : [];

    const submissions = safeAll(db, 'SELECT * FROM contributor_submissions WHERE user_id = ? ORDER BY created_at DESC', id);
    const orderStats = publisher ? safeGet(db, `
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paid,
             SUM(CASE WHEN status = 'awaiting_payment' THEN 1 ELSE 0 END) AS awaiting,
             SUM(CASE WHEN status = 'payment_review' THEN 1 ELSE 0 END) AS review,
             COALESCE(SUM(CASE WHEN status = 'paid' THEN price_cents ELSE 0 END), 0) AS gross_cents,
             COALESCE(SUM(CASE WHEN status = 'paid' THEN commission_cents ELSE 0 END), 0) AS commission_cents
      FROM marketplace_orders WHERE publisher_id = ?
    `, publisher.id) : null;

    const clubEarnings = safeGet(db, `
      SELECT COALESCE(SUM(gross_cents), 0) AS grossCents,
             COALESCE(SUM(platform_commission_cents), 0) AS platformCommissionCents,
             COALESCE(SUM(net_cents), 0) AS netCents,
             COUNT(*) AS orders
      FROM club_creator_earnings WHERE creator_user_id = ? AND order_id NOT IN (SELECT order_id FROM club_entry_refunds)
    `, id) || { grossCents: 0, platformCommissionCents: 0, netCents: 0, orders: 0 };

    const runtimeCfg = readNervixPayRuntimeConfig(getSetting, env);
    const diag = diagnoseCreatorCheckout({
      user,
      membershipActive,
      publisher,
      balance,
      connection,
      offers,
      submissions,
      autoCheckout: runtimeCfg.marketplace_auto_checkout,
      receiptMerchant: runtimeCfg.nervixpay_receipt_merchant,
      env,
    });

    const pendingSubmissions = submissions.filter((s) => s.status === 'submitted').length;
    const summary = {
      userId: user.id,
      login: user.login,
      nick: user.nick,
      email: user.email || '',
      avatar: user.avatar || '',
      banned: Boolean(user.banned),
      isCovered: ownerCovered(db, user.id),
      createdAt: user.created_at,
      membership: {
        active: membershipActive,
        rawActive: Boolean(membershipRow?.active),
        expiresAt: membershipRow?.expires_at || null,
      },
      publisher: publisher ? { ...publisher, balance } : null,
      nervixPay: connection ? {
        status: connection.status,
        merchantId: connection.merchantId,
        mode: connection.mode,
        lastError: connection.lastError,
        credentialExpiresAt: connection.credentialExpiresAt,
      } : null,
      diagnostics: diag,
      counts: {
        submissions: submissions.length,
        pendingSubmissions,
        offers: offers.length,
        paidOrders: Number(orderStats?.paid || 0),
        awaitingOrders: Number(orderStats?.awaiting || 0),
        reviewOrders: Number(orderStats?.review || 0),
        grossOrderCents: Number(orderStats?.gross_cents || 0),
        commissionCents: Number(orderStats?.commission_cents || 0),
      },
      clubEarnings,
    };
    return { ...summary, health: creatorHealth(summary, now()) };
  }

  /** Earnings by month: "in" is what the creator keeps, "out" is OpenPlayers' part. A sale counts when its payment was recorded and a refund when it was made, so an old statement never changes. */
  function moneyOf(creatorId, publisherId) {
    // Access is recorded together with the payment, and only for a completed sale: a payment that waits for review has none.
    const sales = publisherId ? safeAll(db, `SELECT a.created_at AS at, o.price_cents - o.commission_cents AS "in", o.commission_cents AS out
      FROM marketplace_orders o JOIN marketplace_paid_access a ON a.order_id = o.id WHERE o.publisher_id = ?
      UNION ALL SELECT r.created_at, o.commission_cents - o.price_cents, -o.commission_cents
      FROM marketplace_orders o JOIN marketplace_paid_access a ON a.order_id = o.id JOIN marketplace_commerce_refunds r ON r.order_id = o.id WHERE o.publisher_id = ?`, publisherId, publisherId) : [];
    const clubs = safeAll(db, `SELECT created_at AS at, net_cents AS "in", platform_commission_cents AS out FROM club_creator_earnings WHERE creator_user_id = ?
      UNION ALL SELECT r.created_at, -e.net_cents, -e.platform_commission_cents FROM club_creator_earnings e JOIN club_entry_refunds r ON r.order_id = e.order_id WHERE e.creator_user_id = ?`, creatorId, creatorId);
    return { sales: moneyByMonth(sales), clubs: moneyByMonth(clubs) };
  }

  return async function handleAdminCreators(req, res, url) {
    const p = url.pathname;
    if (p !== '/api/admin/creators' && !p.startsWith('/api/admin/creators/')) return false;
    // Defer POST /api/admin/creators (creating a brand-new creator) to admin-provisioning.js
    if (p === '/api/admin/creators' && req.method === 'POST') return false;

    const actor = requireAdmin(req, res);
    if (!actor) return true;

    try {
      if (p === '/api/admin/creators' && req.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const status = (url.searchParams.get('status') || 'all').trim();
        let rows = listCreatorIds().map(summarizeCreator).filter(Boolean);
        if (status === 'attention') rows = rows.filter((r) => r.health.level !== 'good');
        else if (['approved', 'pending', 'suspended', 'rejected'].includes(status)) {
          rows = rows.filter((r) => r.publisher?.status === status);
        } else if (status === 'blocked') {
          rows = rows.filter((r) => !r.diagnostics.checkoutReady);
        }
        if (q) {
          rows = rows.filter((r) =>
            String(r.userId) === q
            || (r.login || '').toLowerCase().includes(q)
            || (r.nick || '').toLowerCase().includes(q)
            || (r.publisher?.display_name || '').toLowerCase().includes(q)
            || (r.publisher?.nervixpay_merchant_id || '').toLowerCase().includes(q));
        }
        rows.sort((a, b) => (b.counts.pendingSubmissions - a.counts.pendingSubmissions) || (a.userId - b.userId));
        json(res, 200, { creators: rows });
        return true;
      }

      const detailMatch = p.match(/^\/api\/admin\/creators\/(\d+)(?:\/(membership|publisher|offers\/([^/]+)\/revoke))?$/);
      if (!detailMatch) return false;
      const creatorId = Number(detailMatch[1]);
      if (!Number.isSafeInteger(creatorId) || creatorId < 1) fail('Invalid creator ID.');
      const actionPath = detailMatch[2];
      const productId = detailMatch[3] ? decodeURIComponent(detailMatch[3]) : null;

      if (!actionPath && req.method === 'GET') {
        const creator = summarizeCreator(creatorId);
        if (!creator) fail('Creator not found.', 404);
        const pubId = creator.publisher?.id;
        const submissions = safeAll(db, 'SELECT * FROM contributor_submissions WHERE user_id = ? ORDER BY created_at DESC', creatorId);
        const offers = pubId ? safeAll(db, `
          SELECT o.*, p.name AS product_name, p.status AS product_status, p.pricing, p.price_cents, p.currency, p.access_scope,
                 a.availability_state, a.required_commission_cents, a.available_cents
          FROM marketplace_commerce_offers o
          LEFT JOIN marketplace_products p ON p.id = o.product_id
          LEFT JOIN marketplace_offer_availability a ON a.product_id = o.product_id
          WHERE o.publisher_id = ?
          ORDER BY o.product_id
        `, pubId) : [];
        const commissionLedger = pubId ? safeAll(db, 'SELECT * FROM marketplace_commission_ledger WHERE publisher_id = ? ORDER BY id DESC LIMIT 50', pubId) : [];
        const orders = pubId ? safeAll(db, `
          SELECT o.*, u.login AS buyer_login, u.nick AS buyer_nick, p.name AS product_name
          FROM marketplace_orders o
          LEFT JOIN users u ON u.id = o.buyer_user_id
          LEFT JOIN marketplace_products p ON p.id = o.product_id
          WHERE o.publisher_id = ?
          ORDER BY o.created_at DESC
          LIMIT 50
        `, pubId) : [];
        const clubEarningsEntries = safeAll(db, `
          SELECT e.order_id, e.gross_cents, e.platform_commission_cents, e.net_cents, e.created_at,
                 co.organizer_id, u.nick AS organizer_nick, r.created_at AS refunded_at
          FROM club_creator_earnings e
          LEFT JOIN club_entry_refunds r ON r.order_id = e.order_id
          LEFT JOIN club_entry_orders co ON co.id = e.order_id
          LEFT JOIN users u ON u.id = co.organizer_id
          WHERE e.creator_user_id = ?
          ORDER BY e.id DESC
          LIMIT 50
        `, creatorId);

        json(res, 200, {
          creator,
          money: moneyOf(creatorId, pubId),
          plugins: versionsByPlugin(submissions, CONTRIBUTOR_PLUGINS),
          submissions,
          offers,
          commissionLedger,
          orders,
          clubEarningsEntries,
        });
        return true;
      }

      if (req.method !== 'POST') fail('Method not allowed.', 405);
      const body = await readBody(req);

      if (actionPath === 'membership') {
        const action = body?.action;
        if (!['grant', 'extend', 'suspend'].includes(action)) fail('Membership action must be grant, extend, or suspend.');
        const reason = reqReason(body?.reason);
        const daysRaw = body?.days === undefined ? 30 : Number(body.days);
        if (!Number.isSafeInteger(daysRaw) || daysRaw < 1 || daysRaw > 3650) fail('Days must be between 1 and 3650.');
        const user = safeGet(db, 'SELECT id, deleted_at FROM users WHERE id = ?', creatorId);
        if (!user || user.deleted_at) fail('User not found.', 404);

        const ownTx = !db.isTransaction;
        if (ownTx) db.exec('BEGIN IMMEDIATE');
        let expiresAt = null;
        let activeAfter = false;
        try {
          const current = safeGet(db, "SELECT active, expires_at FROM organizer_billing_memberships WHERE user_id = ? AND role = 'contributor'", creatorId);
          if (action === 'grant' || action === 'extend') {
            const baseMs = action === 'extend' && current?.expires_at && Date.parse(current.expires_at) > now()
              ? Date.parse(current.expires_at)
              : now();
            expiresAt = new Date(baseMs + daysRaw * 86_400_000).toISOString();
            db.prepare(`INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at)
              VALUES (?, 'contributor', 1, ?)
              ON CONFLICT(user_id, role) DO UPDATE SET active = 1, expires_at = excluded.expires_at`)
              .run(creatorId, expiresAt);
            activeAfter = true;
          } else {
            expiresAt = current?.expires_at || new Date(now()).toISOString();
            db.prepare(`INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at)
              VALUES (?, 'contributor', 0, ?)
              ON CONFLICT(user_id, role) DO UPDATE SET active = 0`)
              .run(creatorId, expiresAt);
            activeAfter = false;
          }
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_creator_membership', JSON.stringify({ creatorId, action, days: daysRaw, expiresAt, reason }));
          if (ownTx) db.exec('COMMIT');
        } catch (err) {
          if (ownTx) db.exec('ROLLBACK');
          throw err;
        }
        json(res, 200, { ok: true, creatorId, action, active: activeAfter, expiresAt });
        return true;
      }

      if (actionPath === 'publisher') {
        const reason = reqReason(body?.reason);
        const pub = safeGet(db, 'SELECT * FROM marketplace_publishers WHERE owner_user_id = ?', creatorId);
        if (!pub) fail('Creator does not have a publisher record yet.', 404);

        const nextDisplay = body?.displayName !== undefined ? String(body.displayName).trim().slice(0, 120) : pub.display_name;
        if (!nextDisplay) fail('Publisher display name cannot be empty.');
        const nextKind = body?.kind !== undefined ? body.kind : pub.kind;
        if (!['individual', 'company'].includes(nextKind)) fail('Publisher kind must be individual or company.');
        const nextMerchant = body?.nervixpayMerchantId !== undefined ? String(body.nervixpayMerchantId).trim() : pub.nervixpay_merchant_id;
        if (!UUID_RE.test(nextMerchant)) fail('NervixPay Merchant ID must be a valid UUID.');

        const nextStatus = body?.status !== undefined ? body.status : pub.status;
        if (!['approved', 'suspended', 'rejected', 'pending'].includes(nextStatus)) fail('Invalid publisher status.');

        if (nextMerchant !== pub.nervixpay_merchant_id) {
          const inFlight = safeGet(db, "SELECT id FROM marketplace_orders WHERE publisher_id = ? AND status = 'awaiting_payment' LIMIT 1", pub.id);
          if (inFlight) {
            fail('Cannot change NervixPay Merchant ID while an awaiting_payment order exists. Wait for expiration or release it first.', 409, 'merchant_locked_in_flight');
          }
        }

        const ts = new Date(now()).toISOString();
        const ownTx = !db.isTransaction;
        if (ownTx) db.exec('BEGIN IMMEDIATE');
        try {
          if (nextStatus !== pub.status && nextStatus !== 'pending' && commerce?.reviewPublisher) {
            commerce.reviewPublisher({ publisherId: pub.id, status: nextStatus, actor: actor.login, reason });
          } else if (nextStatus !== pub.status) {
            db.prepare('UPDATE marketplace_publishers SET status = ?, review_reason = ?, updated_at = ? WHERE id = ?')
              .run(nextStatus, reason, ts, pub.id);
          }
          if (nextDisplay !== pub.display_name || nextKind !== pub.kind || nextMerchant !== pub.nervixpay_merchant_id) {
            db.prepare('UPDATE marketplace_publishers SET display_name = ?, kind = ?, nervixpay_merchant_id = ?, updated_at = ? WHERE id = ?')
              .run(nextDisplay, nextKind, nextMerchant, ts, pub.id);
          }
          safeAll(db, 'SELECT 1'); // no-op guard
          try {
            db.prepare('INSERT INTO marketplace_commerce_events (actor, action, detail, created_at) VALUES (?, ?, ?, ?)')
              .run(actor.login, 'admin_publisher_updated', JSON.stringify({ publisherId: pub.id, displayName: nextDisplay, kind: nextKind, merchantId: nextMerchant, status: nextStatus, reason }), ts);
          } catch { /* ignore if table missing */ }
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_creator_publisher', JSON.stringify({ creatorId, publisherId: pub.id, status: nextStatus, merchantId: nextMerchant, reason }));
          if (ownTx) db.exec('COMMIT');
        } catch (err) {
          if (ownTx) db.exec('ROLLBACK');
          throw err;
        }
        json(res, 200, { ok: true, creator: summarizeCreator(creatorId) });
        return true;
      }

      if (actionPath?.startsWith('offers/') && productId) {
        const reason = reqReason(body?.reason);
        const pub = safeGet(db, 'SELECT * FROM marketplace_publishers WHERE owner_user_id = ?', creatorId);
        if (!pub) fail('Publisher not found.', 404);
        if (!commerce?.revokeOffer) fail('Commerce service unavailable.', 503);
        const result = commerce.revokeOffer({ productId, publisherId: pub.id, actor: actor.login, reason });
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_creator_offer_revoke', JSON.stringify({ creatorId, publisherId: pub.id, productId, reason }));
        json(res, 200, { ok: true, ...result });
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
