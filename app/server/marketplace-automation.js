// SPDX-License-Identifier: AGPL-3.0-only
// Automated Marketplace Checkout & Signed NervixPay Webhook Settlement Engine.
// Never trusts browser redirects: every settlement verifies the HMAC-SHA256
// rawBody signature + server-bound order/merchant/network/token/baseUnits.
import { verifyMarketplaceWebhook } from './marketplace-commerce.js';

const NERVIXPAY_ORIGIN = 'https://nervixpay.live';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

export function createMarketplaceAutomation({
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

  /** Create a direct-to-creator NervixPay checkout link bound to a reserved marketplace order. */
  async function createOrderCheckout({ buyerUserId, productId, idempotencyKey, network = 'polygon', token = 'USDC' }) {
    if (!autoCheckoutEnabled()) fail('Automated marketplace checkout is not enabled on this installation.', 409, 'checkout_disabled');
    const cleanNet = String(network || 'polygon').toLowerCase();
    const cleanTok = String(token || 'USDC').toUpperCase();
    if (!((cleanNet === 'polygon' && cleanTok === 'USDC') || (cleanNet === 'bnb' && ['USDT', 'USDC'].includes(cleanTok)))) {
      fail('Choose Polygon USDC or BNB Chain USDT/USDC.');
    }
    const order = commerce.reserveOrder({ buyerUserId, productId, idempotencyKey });
    const existingBinding = commerce.getPaymentBinding(order.id);
    if (existingBinding) {
      return {
        order,
        binding: existingBinding,
        checkoutUrl: `${NERVIXPAY_ORIGIN}/l/${existingBinding.provider_order_id}?mode=card&ref=${encodeURIComponent(order.id)}`,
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

    const decimals = cleanNet === 'bnb' ? 18 : 6;
    const baseUnits = usdCentsToStableUnits(order.price_cents, decimals);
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
      checkoutUrl: `${NERVIXPAY_ORIGIN}/l/${linkId}?mode=card&ref=${encodeURIComponent(order.id)}`,
      replayed: false,
    };
  }

  /** Process a signed NervixPay webhook atomically and idempotently. */
  function handleSignedWebhook({ rawBody, timestamp, signature }) {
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

    if (payload.type === 'credits.creator.topup') {
      const credited = commerce.creditPublisher({
        publisherId: payload.publisherId,
        amountCents: Number(payload.amountCents),
        reference: payload.paymentId,
        actor: 'nervixpay-webhook',
        kind: 'confirmed_topup',
      });
      const health = commerce.publisherOfferHealth(payload.publisherId);
      return { ok: true, type: payload.type, balance: credited, publisher_offers: health.offers };
    }

    if (payload.type === 'credits.organizer.topup') {
      const actorId = systemAdminId();
      if (!actorId) fail('No active operator account available for organizer credit posting.', 503, 'operator_unavailable');
      const account = billing.credit({
        userId: Number(payload.userId),
        amountCents: Number(payload.amountCents),
        reference: payload.paymentId,
        actor: actorId,
      });
      return { ok: true, type: payload.type, account };
    }

    fail(`Unsupported webhook event type: ${payload.type}`, 400, 'webhook_unsupported');
  }

  return { createOrderCheckout, handleSignedWebhook, autoCheckoutEnabled };
}
