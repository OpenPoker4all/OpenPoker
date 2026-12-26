// SPDX-License-Identifier: AGPL-3.0-only
// NervixPay's merchant-scoped API is the authority; browser messages only request a recheck.
import { validClubEntryFee, validExchangeTotal } from './club-entry-price.js';
import { paymentsForPath, RECENT_PAYMENTS_PATH } from './nervixpay-payment-search.js';
const ORIGIN = 'https://nervixpay.live';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SCOPES = ['integrations:verify', 'payment_links:read', 'payment_links:write', 'payments:read'];
function fail(message, status = 409) { throw Object.assign(new Error(message), { status, code: 'club_entry_payment_unverified' }); }
export const isPaymentUuid = value => typeof value === 'string' && value.length === 36 && UUID.test(value);
function uuid(value) { if (!isPaymentUuid(value)) fail('Invalid payment identifier.', 400); return value; }
const price = cents => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

export function clubEntryCheckoutUrl(order, preferredAsset = 'bnb:USDC') {
  const url = new URL(`/l/${uuid(order.paymentLinkId)}`, ORIGIN);
  url.searchParams.set('mode', 'card');
  url.searchParams.set('prefer', preferredAsset === 'bnb:USDT' ? preferredAsset : 'bnb:USDC');
  url.searchParams.set('ref', order.reference);
  return url.toString();
}
// clubCoupons turns excess into a coupon; allowExtra accepts it and reports it. Otherwise a payment must match the price.
export function verifyClubEntryPayment(order, payment, { clubCoupons = false, allowExtra = false } = {}) {
  if (!payment || payment.status !== 'paid' || payment.test !== false || payment.customerReference !== order.reference || payment.paymentLinkId !== order.paymentLinkId) fail('This payment does not settle your club entry.');
  uuid(payment.id);
  const decimals = payment.network === 'polygon' && payment.currencyToken === 'USDC' ? 6 : payment.network === 'bnb' && ['USDT', 'USDC'].includes(payment.currencyToken) ? 18 : null;
  if (order.expectedNetwork && (payment.network !== order.expectedNetwork || payment.currencyToken !== order.expectedToken)) fail('This payment used a different asset than the checkout required.');
  if (decimals === null || !Number.isSafeInteger(order.feeCents) || order.feeCents <= 0 || order.feeCents > 100000) fail('Unsupported entry payment amount or asset.');
  const units = value => { if (typeof value !== 'string' || !/^[1-9][0-9]{0,35}$/.test(value)) fail('Invalid settled payment amount.'); return BigInt(value); };
  const expected = BigInt(order.feeCents) * 10n ** BigInt(decimals - 2);
  const cent = 10n ** BigInt(decimals - 2);
  const quoted = units(payment.amountBaseUnits), received = units(payment.amountReceivedBaseUnits);
  // Accept the provider's sub-cent matching suffix and verified round-amount rescue, never an underpayment.
  const total = order.checkoutCents ?? order.feeCents;
  if (total !== order.feeCents && (!clubCoupons || !validExchangeTotal(total) || order.feeCents !== 100 || order.expectedNetwork !== 'bnb' || order.expectedToken !== 'USDT')) fail('Invalid exchange quote.');
  const requested = BigInt(total) * cent;
  if (quoted < requested || quoted >= requested + cent || received < requested || (!clubCoupons && !allowExtra && received >= expected + cent)) fail('The settled amount does not match the entry price.');
  if (typeof payment.transactionId !== 'string' || !payment.transactionId || payment.transactionId.length > 200 || !payment.paidAt || !Number.isFinite(Date.parse(payment.paidAt)) || typeof payment.recipientWallet !== 'string' || !payment.recipientWallet) fail('The payment has no final settlement evidence.');
  const excess = (received - expected) / cent;
  if (excess > BigInt(Number.MAX_SAFE_INTEGER)) fail('Overpayment requires review.');
  return { ...(clubCoupons || allowExtra ? { excessCents: Number(excess) } : {}), orderId: order.id, providerOrderId: payment.id, paidAt: payment.paidAt, transactionId: payment.transactionId, network: payment.network, token: payment.currencyToken, amountBaseUnits: payment.amountReceivedBaseUnits };
}

/**
 * The credentials club entry may use, best first: the approved Club Entry publisher's own connection
 * (it renews itself), then the operator's environment token. Each must prove it belongs to the
 * configured club merchant before use, or money would reach another account.
 */
export function clubEntryConnections({ db, connections, merchantId, publisherId, token }) {
  if (!merchantId) return [];
  const owner = publisherId && db.prepare("SELECT owner_user_id id FROM marketplace_publishers WHERE id=? AND status='approved'").get(publisherId)?.id;
  const connection = owner ? connections.connectionFor(owner) : null;
  return [
    ...(connection?.merchantId === merchantId ? [{ token: connection.token, managed: true }] : []),
    ...(token ? [{ token, managed: false }] : []),
  ];
}

// NervixPay limits how many links a merchant can have, so one club cannot use them all up.
const NEW_PRICES_PER_CLUB = 5;
const NEW_PRICES_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const REFUSED_LINK_RETRY_MS = 10 * 60 * 1000;
const FAILED_LINK_RETRY_MS = 60 * 1000;

/** Whether this club may open this price; retries of a price it already opened do not count again. */
function newPriceAllowed(db, organizerId, feeCents, at) {
  db.exec('CREATE TABLE IF NOT EXISTS club_entry_link_openings(organizer_id INTEGER NOT NULL,fee_cents INTEGER NOT NULL,opened_at INTEGER NOT NULL)');
  return db.prepare('SELECT COUNT(DISTINCT fee_cents) n FROM club_entry_link_openings WHERE organizer_id=? AND fee_cents<>? AND opened_at>?').get(organizerId, feeCents, at - NEW_PRICES_WINDOW_MS).n < NEW_PRICES_PER_CLUB;
}

/** A live, active link that charges exactly this fee in the accepted stablecoins. */
function validFeeLink(link, feeCents, exchange = false) {
  return link?.mode === 'live' && link.active === true && link.linkType === 'embed' && UUID.test(link.id)
    && Array.isArray(link.prices) && link.prices.length > 0 && link.prices.every(p => (!exchange || (p.network === 'bnb' && p.currencyToken === 'USDT'))
      && (p.network === 'polygon' && p.currencyToken === 'USDC' || p.network === 'bnb' && ['USDC', 'USDT'].includes(p.currencyToken))
      && p.pricingMode === 'fixed' && Number(p.amount) === feeCents / 100);
}

export function createClubEntryProvider({ token, merchantId, fetchImpl = fetch, now = Date.now,
  resolveConnections } = {}) {
  let checkedAt = 0, checkedTokens = null, active = null, creationBlockedUntil = 0;
  const fixed = token ? [{ token, managed: false }] : [];
  const candidates = () => (merchantId ? resolveConnections?.() ?? fixed : []);
  const pendingLinks = new Map(), capabilityCache = new Map(), pendingCapabilities = new Map();
  async function send(bearer, path, body) {
    let response;
    try {
      response = await fetchImpl(ORIGIN + '/api/v1' + path, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { authorization: `Bearer ${bearer}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch { fail('NervixPay could not be reached. No access has been granted.', 503); }
    if (!response.ok) throw Object.assign(new Error('NervixPay could not confirm this request. Try again later.'), { status: 503, providerStatus: response.status });
    return response.json();
  }
  async function verified(bearer) {
    try {
      const result = await send(bearer, '/verify');
      return result.merchant?.id === merchantId && result.merchant?.blocked === false && result.credential?.mode === 'live' && SCOPES.every(scope => result.credential?.scopes?.includes(scope));
    } catch { return false; }
  }
  /** The first credential NervixPay confirms for this merchant, or null. */
  async function connection() {
    const list = candidates(), tokens = list.map(item => item.token).join('\n');
    if (!list.length) return null;
    if (tokens === checkedTokens && now() - checkedAt < (active ? 60000 : 5000)) return active;
    let found = null;
    for (const item of list) if (await verified(item.token)) { found = item; break; }
    active = found; checkedAt = now(); checkedTokens = tokens;
    return found;
  }
  async function request(path, body) {
    // A caller's single fixed token needs no choosing; one picked from several must be confirmed first.
    const current = resolveConnections ? await connection() : candidates()[0];
    if (!current) fail('Club Entry payments are not available right now.', 503);
    return send(current.token, path, body);
  }
  const ready = async () => !!await connection();
  async function cachedCapability(key, check) {
    const cached = capabilityCache.get(key);
    if (cached && now() - cached.checkedAt < (cached.value ? 60000 : 5000)) return cached.value;
    if (pendingCapabilities.has(key)) return pendingCapabilities.get(key);
    const task = (async () => {
      let value = false;
      try { value = await check(); } catch { value = false; }
      capabilityCache.set(key, { value, checkedAt: now() });
      return value;
    })();
    pendingCapabilities.set(key, task);
    try { return await task; } finally { pendingCapabilities.delete(key); }
  }
  async function linkSupports(linkId, feeCents, network, tokenName) {
    if (!isPaymentUuid(linkId) || !Number.isSafeInteger(feeCents) || feeCents < 1 || !await ready()) return false;
    return cachedCapability(`${linkId}:${feeCents}:${network}:${tokenName}`, async () => {
      const link = (await request(`/payment-links?id=${encodeURIComponent(linkId)}`)).items?.find(item => item.id === linkId);
      return link?.mode === 'live' && link.active === true && link.linkType === 'embed' && Array.isArray(link.prices) && link.prices.length > 0
        && link.prices.every(priceOption => priceOption.network === network && priceOption.currencyToken === tokenName
          && priceOption.pricingMode === 'fixed' && Number(priceOption.amount) === feeCents / 100);
    });
  }
  /** Whether checkout can open for this price through an approved connection. Never creates a link. */
  async function canLinkFee(db, feeCents, organizerId) {
    if (!validClubEntryFee(feeCents) || feeCents === 0 || !(await connection())?.managed) return false;
    const linksExist = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='club_entry_provider_links'").get();
    const saved = linksExist && db.prepare('SELECT link_id id FROM club_entry_provider_links WHERE merchant_id=? AND fee_cents=?').get(merchantId, feeCents);
    if (!saved) return now() >= creationBlockedUntil && newPriceAllowed(db, organizerId, feeCents, now());
    return cachedCapability(`saved:${saved.id}:${feeCents}`, async () =>
      validFeeLink((await request(`/payment-links?id=${encodeURIComponent(saved.id)}`)).items?.find(link => link.id === saved.id), feeCents));
  }
  /** Create a link; a refusal is remembered so clubs stop offering a checkout that cannot open. */
  async function createLink(details, prices) {
    if (now() < creationBlockedUntil) fail('NervixPay cannot open this payment right now. Try again later.', 503);
    const create = list => request('/payment-links', { ...details, prices: list });
    try {
      try { return (await create(prices)).paymentLink; }
      catch (error) {
        // A merchant without a Polygon wallet can still be paid on BNB, which checkout opens by default.
        if (error.providerStatus !== 400 || prices.length < 2) throw error;
        return (await create(prices.filter(item => item.network === 'bnb'))).paymentLink;
      }
    } catch (error) {
      const refused = error.providerStatus >= 400 && error.providerStatus < 500;
      creationBlockedUntil = now() + (refused ? REFUSED_LINK_RETRY_MS : FAILED_LINK_RETRY_MS);
      console.error(`NervixPay did not create a club entry link (${error.providerStatus || 'no reply'}). Check the merchant's receiving wallets, verification and link limit.`);
      throw error;
    }
  }
  async function linkForFee(db, feeCents, exchange = false, organizerId = null) {
    if (exchange && !validExchangeTotal(feeCents)) fail('Invalid exchange total.', 400);
    const table = exchange ? 'club_exchange_provider_links' : 'club_entry_provider_links';
    const key = table + ':' + feeCents;
    if (!Number.isSafeInteger(feeCents) || feeCents < 1 || feeCents > 100000) fail('Invalid entry fee.', 400);
    if (!await ready()) fail('Club Entry payments are not configured yet.', 503);
    if (pendingLinks.has(key)) return pendingLinks.get(key);
    const task = (async () => {
      db.exec(`CREATE TABLE IF NOT EXISTS ${table} (merchant_id TEXT NOT NULL,fee_cents INTEGER NOT NULL,link_id TEXT NOT NULL,PRIMARY KEY(merchant_id,fee_cents))`);
      const saved = db.prepare(`SELECT link_id FROM ${table} WHERE merchant_id=? AND fee_cents=?`).get(merchantId, feeCents);
      const valid = link => validFeeLink(link, feeCents, exchange);
      if (saved) {
        const found = (await request(`/payment-links?id=${encodeURIComponent(saved.link_id)}`)).items?.find(link => link.id === saved.link_id);
        if (valid(found)) return found.id;
        fail('The configured entry payment link needs operator review.', 503);
      }
      const itemName = exchange ? `OpenPlayers Club USDT ${price(feeCents)}` : `OpenPlayers Club Entry USD ${price(feeCents)}`;
      const existing = (await request('/payment-links')).items?.find(link => link.itemName === itemName && valid(link));
      const counted = !existing && !exchange && !!organizerId;
      if (counted) {
        if (!newPriceAllowed(db, organizerId, feeCents, now())) fail('This club has opened too many new entry prices. Ask the organizer to use an earlier price.', 429);
        // Take the place before the request, so checkouts for several prices cannot pass the limit together.
        db.prepare('INSERT INTO club_entry_link_openings VALUES(?,?,?)').run(organizerId, feeCents, now());
      }
      const link = existing || await createLink({
        linkType: 'embed', itemName, displayTitle: 'OpenPlayers · Club Entry',
        description: exchange ? '1 USDT for Club entry. Verified excess becomes an account coupon for Club entry or Organizer fees. No withdrawals.' : 'One-time club admission. Access opens after server verification. This payment does not buy player chips. Network fees are separate.',
        theme: 'dark', accentColor: '#e8c46c', backgroundColor: '#160b1e', showBranding: true, showMerchantChip: true, showExactAmountBox: true,
      }, exchange ? [{ network: 'bnb', currencyToken: 'USDT', amount: price(feeCents), pricingMode: 'fixed' }]
        : [{ network: 'bnb', currencyToken: 'USDC', amount: price(feeCents), pricingMode: 'fixed' }, { network: 'polygon', currencyToken: 'USDC', amount: price(feeCents), pricingMode: 'fixed' }]).catch(error => {
        // A refusal created nothing. After a lost reply the link may exist, so its place stays taken.
        if (counted && error.providerStatus >= 400 && error.providerStatus < 500) db.prepare('DELETE FROM club_entry_link_openings WHERE organizer_id=? AND fee_cents=?').run(organizerId, feeCents);
        throw error;
      });
      if (!valid(link)) fail('NervixPay did not return a valid live entry link.', 503);
      db.prepare(`INSERT INTO ${table} VALUES(?,?,?)`).run(merchantId, feeCents, link.id);
      return link.id;
    })();
    pendingLinks.set(key, task);
    try { return await task; } finally { pendingLinks.delete(key); }
  }
  const payment = async paymentId => (await request(`/payments/${uuid(paymentId)}`)).payment;
  const recentPayments = async () => (await request(RECENT_PAYMENTS_PATH)).items || [];
  const paymentsFor = async reference => (await request(paymentsForPath(reference))).items || [];
  return { configured: () => candidates().length > 0, ready, linkSupports, canLinkFee, linkForFee, payment, recentPayments, paymentsFor };
}
