// SPDX-License-Identifier: AGPL-3.0-only
// Automated Marketplace Checkout & Signed NervixPay Webhook Settlement Engine.
// Accept only signed events or receipts retrieved directly with the publisher credential.
import { CHECKOUT_NETWORK, CHECKOUT_TOKEN } from './checkout-asset.js';
import { createClubEntryProvider, verifyClubEntryPayment } from './club-entry-provider.js';
import { marketplaceCommissionCents, verifyMarketplaceWebhook } from './marketplace-commerce.js';
import { findPayments } from './nervixpay-payment-search.js';
import { recordUnmatchedPayment } from './marketplace-unmatched-payments.js';

const NERVIXPAY_ORIGIN = 'https://nervixpay.live';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CLOSED_ORDERS_EVERY_MS = 5 * 60 * 1000;
// verifyClubEntryPayment refuses every higher price; those orders are settled by the webhook alone.
const VERIFIED_UP_TO_CENTS = 100_000;

function fail(message, status = 400, code = 'marketplace_automation_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

function usdString(cents) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/** Convert USD cents to 6-decimal stablecoin base units (e.g. 100 cents = $1.00 = "1000000"). */
export function usdCentsToStableUnits(cents, decimals = 6) {
  if (!Number.isSafeInteger(cents) || cents <= 0) fail('Amount must be positive integer cents.');
  if (!Number.isSafeInteger(decimals) || decimals < 2 || decimals > 18) fail('Unsupported token decimals.');
  return (BigInt(cents) * (10n ** BigInt(decimals - 2))).toString();
}

// Merchant webhook credentials are isolated from operator billing and credit events.
function merchantSecret(id) {
  try {
    const keys = JSON.parse(process.env.OPENPLAYERS_MARKETPLACE_MERCHANT_SECRETS || '{}');
    return Object.hasOwn(keys,id) && typeof keys[id] === 'string' ? keys[id] : '';
  } catch { return ''; }
}

export function createMarketplaceAutomation({
  merchantWebhookSecret = merchantSecret,
  receiptMerchant = process.env.OPENPLAYERS_MARKETPLACE_RECEIPT_MERCHANT || '',
  db,
  commerce,
  billing,
  resolvePublisherConnection,
  webhookSecret = () => process.env.OPENPLAYERS_MARKETPLACE_WEBHOOK_SECRET || process.env.GGPOKER_MARKETPLACE_WEBHOOK_SECRET || '',
  autoCheckoutEnabled = () => (process.env.OPENPLAYERS_MARKETPLACE_AUTO_CHECKOUT || process.env.GGPOKER_MARKETPLACE_AUTO_CHECKOUT) === 'on',
  systemAdminId = () => db.prepare('SELECT id FROM users WHERE is_admin=1 AND banned=0 AND deleted_at IS NULL ORDER BY id LIMIT 1').get()?.id || null,
  fetchImpl = fetch,
  now = Date.now,
}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS marketplace_webhook_receipts (
      event_id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      processed_at TEXT NOT NULL
    );
  `);

  const currentReceiptMerchant = () => (typeof receiptMerchant === 'function' ? receiptMerchant() : receiptMerchant) || '';

  const checkoutUrl = (linkId, orderId) => `${NERVIXPAY_ORIGIN}/l/${linkId}?mode=card&ref=${encodeURIComponent(orderId)}`;
  const openOrders = db.prepare(`SELECT o.id,o.product_id,o.idempotency_key,b.provider_order_id AS link_id FROM marketplace_orders o
    LEFT JOIN marketplace_payment_bindings b ON b.order_id=o.id
    WHERE o.buyer_user_id=? AND o.product_id LIKE 'contrib-%' AND o.status='awaiting_payment' AND o.expires_at>?`);

  function creatorPurchases(buyerUserId) {
    const active = commerce.listPaidAccess(buyerUserId)
      .filter(row => row.product_id.startsWith('contrib-') && row.status === 'active' && commerce.hasPaidAccess(buyerUserId,row.product_id))
      .map(row => row.product_id);
    const pending = db.prepare(`SELECT DISTINCT product_id FROM marketplace_orders WHERE buyer_user_id=?
      AND product_id LIKE 'contrib-%' AND (status='payment_review' OR (status='awaiting_payment' AND expires_at>?))`)
      .all(buyerUserId,new Date(now()).toISOString()).map(row=>row.product_id);
    // The buyer's own payment pages that can still be paid, so that one closed by mistake can be opened again.
    const checkouts = Object.fromEntries(openOrders.all(buyerUserId,new Date(now()).toISOString())
      .filter(row => row.link_id).map(row => [row.product_id,checkoutUrl(row.link_id,row.id)]));
    return {active,pending,checkouts};
  }

  function creatorOffers(buyerUserId) {
    if (!autoCheckoutEnabled()) return [];
    const offers = db.prepare(`SELECT DISTINCT p.id, p.access_scope, p.price_cents, o.publisher_id, m.owner_user_id, m.nervixpay_merchant_id
      FROM marketplace_products p JOIN marketplace_commerce_offers o ON o.product_id=p.id
      JOIN marketplace_publishers m ON m.id=o.publisher_id
      JOIN contributor_submissions s ON p.id='contrib-'||s.plugin_id AND s.publisher_id=m.id
      JOIN users u ON u.id=m.owner_user_id
      WHERE s.status='published' AND m.status='approved' AND u.banned=0 AND u.deleted_at IS NULL
        AND p.status='available' AND p.pricing='one_time' AND p.currency='USD' AND p.price_cents>0
        AND m.owner_user_id<>? AND NOT EXISTS (SELECT 1 FROM marketplace_entitlements e
          WHERE e.user_id=? AND e.product_id=p.id AND e.status='active'
          AND (e.expires_at IS NULL OR julianday(e.expires_at)>julianday(?)))
      ORDER BY p.id LIMIT 200`).all(buyerUserId,buyerUserId,new Date(now()).toISOString());
    // reserveOrder releases expired holds transactionally. Project those credits
    // here so browsing is read-only and an abandoned quote cannot hide the offer.
    const expired = db.prepare(`SELECT COALESCE(SUM(commission_cents),0) AS cents FROM marketplace_orders
      WHERE publisher_id=? AND status='awaiting_payment' AND expires_at<=?`);
    const stamp = new Date(now()).toISOString();
    const activeReceiptMerchant = currentReceiptMerchant();
    return offers.filter(row => {
      if (row.access_scope !== 'player' && !billing.membershipActive(buyerUserId,'organizer')) return false;
      const canReadReceipts = activeReceiptMerchant && activeReceiptMerchant === row.nervixpay_merchant_id && row.price_cents <= 100000;
      if (!canReadReceipts && !merchantWebhookSecret(row.nervixpay_merchant_id)) return false;
      if (commerce.hasPaidAccess(buyerUserId,row.id) || !billing.membershipActive(row.owner_user_id,'contributor')
        || commerce.balance(row.publisher_id).available_cents + expired.get(row.publisher_id,stamp).cents < marketplaceCommissionCents(row.price_cents)) return false;
      const connection = resolvePublisherConnection(row.owner_user_id);
      return connection?.token && connection.merchantId === row.nervixpay_merchant_id;
    }).map(row => row.id);
  }

  const PENDING = 'A checkout is already pending for this plugin. Check your orders before paying.';
  const opening = new Set();
  /** Create a direct-to-creator NervixPay checkout link bound to a reserved marketplace order, one at a time for a buyer and product. */
  async function createOrderCheckout(request) {
    const key = `${request.buyerUserId}:${request.productId}`;
    if (opening.has(key)) fail(PENDING, 409);
    opening.add(key);
    try { return await openCheckout(request); }
    finally { opening.delete(key); }
  }

  async function openCheckout({ buyerUserId, productId, idempotencyKey, expectedPriceCents, network = 'polygon', token = 'USDC' }) {
    if (!autoCheckoutEnabled()) fail('Automated marketplace checkout is not enabled on this installation.', 409, 'checkout_disabled');
    const cleanNet = String(network || 'polygon').toLowerCase();
    const cleanTok = String(token || 'USDC').toUpperCase();
    if (cleanNet !== CHECKOUT_NETWORK || cleanTok !== CHECKOUT_TOKEN) {
      fail('Pay with USDC on Polygon.');
    }
    if (typeof productId === 'string' && productId.startsWith('contrib-')) {
      const open = openOrders.all(buyerUserId, new Date(now()).toISOString()).find(row => row.product_id === productId);
      // The same request again gets the same payment page.
      if (open?.link_id && open.idempotency_key === idempotencyKey) return {
        order: commerce.getOrder(open.id), binding: commerce.getPaymentBinding(open.id), checkoutUrl: checkoutUrl(open.link_id, open.id), replayed: true,
      };
      // A restart can leave a hold whose payment page was never shown to anyone. It cannot be paid, so it must not block the buyer.
      if (open && !open.link_id) commerce.releaseOrder({ orderId: open.id, reason: 'Checkout was interrupted before its payment page opened', actor: 'marketplace-checkout' });
      const current = db.prepare('SELECT price_cents FROM marketplace_products WHERE id=?').get(productId);
      if (!current || current.price_cents !== expectedPriceCents) fail('Price changed. Refresh the Marketplace.', 409);
      if (creatorPurchases(buyerUserId).pending.includes(productId)) fail(PENDING, 409);
      if (!creatorOffers(buyerUserId).includes(productId)) fail('Creator checkout is unavailable for this account.', 409);
    }
    const order = commerce.reserveOrder({ buyerUserId, productId, idempotencyKey });
    if (order.status !== 'awaiting_payment' || order.expires_at <= new Date(now()).toISOString()) fail('Checkout is no longer payable.', 409);
    const existingBinding = commerce.getPaymentBinding(order.id);
    if (existingBinding) {
      return {
        order,
        binding: existingBinding,
        checkoutUrl: checkoutUrl(existingBinding.provider_order_id, order.id),
        replayed: true,
      };
    }
    const publisher = commerce.getPublisher(order.publisher_id);
    const conn = typeof resolvePublisherConnection === 'function' ? resolvePublisherConnection(publisher.owner_user_id) : null;
    if (!conn || !conn.token || conn.merchantId !== publisher.nervixpay_merchant_id) {
      commerce.releaseOrder({ orderId: order.id, reason: 'Creator NervixPay connection unavailable', actor: 'marketplace-checkout' });
      fail('This creator has not connected an active NervixPay merchant yet.', 503, 'creator_nervixpay_unavailable');
    }

    const amountStr = usdString(order.price_cents);
    let response;
    try {
      response = await fetchImpl(`${NERVIXPAY_ORIGIN}/api/v1/payment-links`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${conn.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          linkType: 'embed',
          itemName: `OpenPlayers Marketplace · ${order.product_id} · ${order.id}`,
          displayTitle: `OpenPlayers · ${order.product_id}`,
          description: `Direct creator license payment to ${publisher.display_name}. Platform 20% royalty is deducted from creator prepaid credits.`,
          prices: [{ network: cleanNet, currencyToken: cleanTok, amount: amountStr, pricingMode: 'fixed' }],
          theme: 'dark',
          accentColor: '#e8c46c',
          backgroundColor: '#160b1e',
          showBranding: true,
          showMerchantChip: true,
          showExactAmountBox: true,
        }),
      });
    } catch {
      commerce.releaseOrder({ orderId: order.id, reason: 'NervixPay unreachable during checkout creation', actor: 'marketplace-checkout' });
      fail('NervixPay is temporarily unreachable. Order reservation released.', 503, 'provider_unreachable');
    }
    if (!response.ok) {
      commerce.releaseOrder({ orderId: order.id, reason: `NervixPay rejected link (${response.status})`, actor: 'marketplace-checkout' });
      fail('NervixPay could not create a payment link for this creator.', 503, 'provider_rejected');
    }
    const body = await response.json();
    const linkId = body?.paymentLink?.id;
    if (typeof linkId !== 'string' || !UUID_RE.test(linkId)) {
      commerce.releaseOrder({ orderId: order.id, reason: 'Invalid NervixPay link ID', actor: 'marketplace-checkout' });
      fail('NervixPay returned an invalid payment link identifier.', 503, 'provider_invalid');
    }

    const baseUnits = usdCentsToStableUnits(order.price_cents, 6); // USDC on Polygon has 6 decimals.
    const binding = commerce.bindPayment({
      orderId: order.id,
      providerOrderId: linkId,
      merchantId: publisher.nervixpay_merchant_id,
      network: cleanNet,
      token: cleanTok,
      amountBaseUnits: baseUnits,
      actor: 'marketplace-checkout',
    });
    return {
      order,
      binding,
      checkoutUrl: checkoutUrl(linkId, order.id),
      replayed: false,
    };
  }

  // The merchant may already use its single webhook for another project.
  // Read only bound Creator orders and keep late receipts in the ledger's review flow.
  let closedCheckedAt = -Infinity;
  async function reconcileCreatorPayments() {
    const activeReceiptMerchant = currentReceiptMerchant();
    if (!activeReceiptMerchant) return 0;
    const orders = db.prepare(`SELECT o.price_cents, o.status AS order_status, o.created_at AS ordered_at, p.owner_user_id, b.*
      FROM marketplace_orders o JOIN marketplace_payment_bindings b ON b.order_id=o.id
      JOIN marketplace_publishers p ON p.id=o.publisher_id
      WHERE b.provider='nervixpay' AND b.merchant_id=? AND p.nervixpay_merchant_id=b.merchant_id
        AND o.product_id LIKE 'contrib-%' AND o.status IN ('awaiting_payment','expired','cancelled','paid','payment_review')
        AND o.expires_at>?`).all(activeReceiptMerchant,new Date(now()-86400000).toISOString());
    if (!orders.length) return 0;
    // Closed orders can only be paid twice. They wait for the recent list and never use up a lookup of an open order.
    const closed = row => ['paid','payment_review'].includes(row.order_status);
    const open = orders.filter(row => !closed(row));
    if (!open.length && now() - closedCheckedAt < CLOSED_ORDERS_EVERY_MS) return 0;
    closedCheckedAt = now();
    const owners = new Set(orders.map(row => row.owner_user_id));
    const connection = Array.from(owners, id => resolvePublisherConnection(id))
      .find(conn => conn?.token && conn.merchantId === activeReceiptMerchant);
    if (!connection) return 0;
    const provider = createClubEntryProvider({...connection,fetchImpl});
    const byLink = new Map(orders.map(row=>[row.provider_order_id,row]));
    let settled = 0;
    for (const payment of await findPayments(provider, open.map(row => row.order_id), now)) {
      const row = byLink.get(payment?.paymentLinkId);
      if (!row || payment.status !== 'paid'
        || typeof payment.id !== 'string' || !UUID_RE.test(payment.id)
        || Date.parse(payment.paidAt) < Date.parse(row.ordered_at) || Date.parse(payment.paidAt) > now()) continue;
      // Test payments and payments without final evidence are not money that arrived.
      const unmatched = () => { if (payment.test === false && payment.recipientWallet) recordUnmatchedPayment({db,orderId:row.order_id,payment,actor:'nervixpay-receipt',now}); };
      if (closed(row)) { unmatched(); continue; }
      try {
        verifyClubEntryPayment({id:row.order_id,reference:row.order_id,paymentLinkId:row.provider_order_id,
          feeCents:row.price_cents,expectedToken:row.token,expectedNetwork:row.network},payment);
      } catch { if (row.price_cents <= VERIFIED_UP_TO_CENTS) unmatched(); continue; }
      const result = commerce.settleOrder({providerOrderId:row.provider_order_id,paymentId:payment.id,
        transactionId:payment.transactionId,merchantId:activeReceiptMerchant,network:row.network,token:row.token,
        amountBaseUnits:row.amount_base_units,paidAt:payment.paidAt,actor:'nervixpay-receipt'});
      byLink.delete(row.provider_order_id);
      if (!result.replayed && result.order.status==='paid') settled++;
    }
    return settled;
  }

  // Untrusted link id selects a candidate key only. Authenticate the original bytes
  // before processing any fields. A merchant cannot sign operator credit events.
  function merchantPayment(rawBody, header) {
    let event;
    try { event = JSON.parse(rawBody.toString()); } catch { fail('Malformed payment event.'); }
    const match = /^t=(\d{1,13}),v1=([a-f0-9]{64})$/i.exec(header);
    const binding = typeof event?.paymentLinkId === 'string' && UUID_RE.test(event.paymentLinkId)
      && db.prepare("SELECT * FROM marketplace_payment_bindings WHERE provider='nervixpay' AND provider_order_id=?").get(event.paymentLinkId);
    if (!match || !binding || !verifyMarketplaceWebhook({rawBody,timestamp:match[1],signature:match[2],
      secret:merchantWebhookSecret(binding.merchant_id),now:now()})) fail('Invalid payment signature.',401);
    if (event.event !== 'payment.paid' || event.test !== false || typeof event.orderId !== 'string'
      || !UUID_RE.test(event.orderId) || typeof event.transactionId !== 'string' || !event.transactionId.trim()
      || typeof event.paidAt !== 'string' || !Number.isFinite(Date.parse(event.paidAt))) fail('Expected a settled live payment.');
    try { return settleMerchantEvent(event, binding); }
    catch (error) {
      if (error.status === 409) recordUnmatchedPayment({db,orderId:binding.order_id,payment:{...event,id:event.orderId},actor:'nervixpay-webhook',now});
      throw error;
    }
  }

  function settleMerchantEvent(event, binding) {
    if (event.customerReference !== binding.order_id) fail('Payment reference mismatch.',409);
    if (event.network !== binding.network || event.currencyToken !== binding.token) fail('Payment asset mismatch.',409);
    const received = event.amountReceivedBaseUnits;
    if (typeof received !== 'string' || !/^[1-9]\d{0,35}$/.test(received)) fail('Invalid received amount.');
    const extra = BigInt(received) - BigInt(binding.amount_base_units);
    // NervixPay adds a sub-cent recognition suffix. Charge commission on the quoted license.
    if (extra < 0n || extra >= (binding.network === 'bnb' ? 10n**16n : 10000n)) fail('Payment amount mismatch.',409);
    const result = commerce.settleOrder({providerOrderId:event.paymentLinkId,paymentId:event.orderId,transactionId:event.transactionId,
      merchantId:binding.merchant_id,network:event.network,token:event.currencyToken,
      amountBaseUnits:binding.amount_base_units,paidAt:event.paidAt,actor:'nervixpay-webhook'});
    return {ok:true,settled:!result.replayed && result.order.status==='paid'};
  }

  /** Process a signed NervixPay webhook atomically and idempotently. */
  function handleSignedWebhook({ rawBody, timestamp, signature }) {
    if (typeof signature === 'string' && signature.startsWith('t=')) return merchantPayment(rawBody,signature);
    const secret = webhookSecret();
    if (!secret) fail('Marketplace webhook secret is not configured.', 503, 'webhook_unconfigured');
    const valid = verifyMarketplaceWebhook({ rawBody, timestamp, signature, secret, now: now() });
    if (!valid) fail('Invalid or expired webhook signature.', 401, 'webhook_unauthorized');
    let payload;
    try {
      payload = JSON.parse(typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8'));
    } catch {
      fail('Malformed webhook JSON.', 400, 'webhook_malformed');
    }
    if (!payload || typeof payload !== 'object' || typeof payload.type !== 'string') {
      fail('Webhook payload requires an event type.', 400, 'webhook_invalid');
    }

    if (payload.type === 'marketplace.order.paid') {
      const result = commerce.settleOrder({
        providerOrderId: payload.providerOrderId,
        paymentId: payload.paymentId,
        merchantId: payload.merchantId,
        network: payload.network,
        token: payload.token,
        amountBaseUnits: String(payload.amountBaseUnits),
        paidAt: payload.paidAt || new Date(now()).toISOString(),
        actor: 'nervixpay-webhook',
      });
      const health = commerce.publisherOfferHealth(result.order.publisher_id);
      return { ok: true, type: payload.type, settled: !result.replayed, order: result.order, access: result.access, publisher_offers: health.offers };
    }

    // A payment that may already be credited is refused, and kept for an administrator to compare.
    const topUp = add => {
      try { return add(); }
      catch (error) {
        if (['topup_possible_duplicate', 'reference_conflict'].includes(error.code)) {
          const detail = JSON.stringify({ type: payload.type, payment_id: payload.paymentId, transaction_id: payload.transactionId ?? null,
            amount_cents: Number(payload.amountCents), account: payload.publisherId ?? payload.userId, reason: error.code });
          if (!db.prepare("SELECT 1 FROM audit_log WHERE action='topup_held' AND detail=?").get(detail))
            db.prepare("INSERT INTO audit_log(actor,action,detail) VALUES ('nervixpay-webhook','topup_held',?)").run(detail);
        }
        throw error;
      }
    };

    if (payload.type === 'credits.creator.topup') {
      const credited = topUp(() => commerce.creditPublisher({
        publisherId: payload.publisherId,
        amountCents: Number(payload.amountCents),
        reference: payload.paymentId,
        transactionId: payload.transactionId,
        signed: true,
        actor: 'nervixpay-webhook',
        kind: 'confirmed_topup',
      }));
      const health = commerce.publisherOfferHealth(payload.publisherId);
      return { ok: true, type: payload.type, balance: credited, publisher_offers: health.offers };
    }

    if (payload.type === 'credits.organizer.topup') {
      const actorId = systemAdminId();
      if (!actorId) fail('No active operator account available for organizer credit posting.', 503, 'operator_unavailable');
      const account = topUp(() => billing.credit({
        userId: Number(payload.userId),
        amountCents: Number(payload.amountCents),
        reference: payload.paymentId,
        transactionId: payload.transactionId,
        signed: true,
        actor: actorId,
      }));
      return { ok: true, type: payload.type, account };
    }

    fail(`Unsupported webhook event type: ${payload.type}`, 400, 'webhook_unsupported');
  }

  return { reconcileCreatorPayments, creatorOffers, creatorPurchases, createOrderCheckout, handleSignedWebhook, autoCheckoutEnabled };
}
