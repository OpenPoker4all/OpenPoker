// SPDX-License-Identifier: AGPL-3.0-only
// A stand-in for NervixPay on this computer. It answers the requests OpenPoker makes, with invented merchants
// and payments, and can misbehave on demand. It holds no money, takes no key and never contacts anyone.
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const SCOPES = ['integrations:verify', 'payment_links:read', 'payment_links:write', 'payments:read'];
const DECIMALS = { 'polygon:USDC': 6, 'bnb:USDC': 18, 'bnb:USDT': 18 };
const HOUR = 3_600_000;

/** Cents as the coin's smallest units, plus the tiny suffix NervixPay adds to recognise a payment. */
export function baseUnits(cents, network = 'polygon', token = 'USDC', suffix = 0) {
  return String(BigInt(cents) * 10n ** BigInt((DECIMALS[`${network}:${token}`] ?? 6) - 2) + BigInt(suffix));
}

/**
 * Start the service on a free local port. `mode: 'test'` marks every answer as test data, as a real test
 * mode would; the default 'live' is what OpenPoker expects from a working merchant.
 */
export async function startSimulator({ mode = 'live' } = {}) {
  const merchants = new Map(), tokens = new Map(), links = new Map(), payments = [], devices = new Map();
  const requests = [];
  let trouble = null;

  function addMerchant({ token = `sim-${randomUUID()}`, id = randomUUID() } = {}) {
    const merchant = { id, token, secret: randomBytes(24).toString('hex') };
    merchants.set(id, merchant);
    tokens.set(token, { merchantId: id, credentialId: randomUUID() });
    return merchant;
  }

  function addLink(merchantId, body) {
    const link = { ...body, id: randomUUID(), merchantId, mode, active: true };
    links.set(link.id, link);
    return link;
  }

  /** A customer pays a link. Anything a real payment could get wrong can be overridden. */
  function pay(linkId, { cents, network = 'polygon', token = 'USDC', reference = null, paidAt = Date.now(), suffix = 7, ...change } = {}) {
    const link = links.get(linkId);
    const quoted = Math.round(Number(link.prices[0].amount) * 100);
    const payment = {
      id: randomUUID(), merchantId: link.merchantId, paymentLinkId: linkId, customerReference: reference, status: 'paid', test: mode === 'test',
      network, currencyToken: token, amountBaseUnits: baseUnits(quoted, network, token, suffix),
      amountReceivedBaseUnits: baseUnits(cents ?? quoted, network, token, suffix),
      transactionId: `0x${randomBytes(32).toString('hex')}`, paidAt: new Date(paidAt).toISOString(), recipientWallet: '0xsimulated-merchant-wallet', ...change,
    };
    payments.unshift(payment);
    return payment;
  }

  /**
   * The signed `payment.paid` notice for a payment: raw body and headers in the form NervixPay sends since
   * 15 December 2026. `parts` leaves some of the signature out, such as the older form without v2.
   */
  function notice(payment, { secret = merchants.get(payment.merchantId).secret, at = Date.now(), parts = ['t', 'v1', 'v2'], delivery = randomUUID(), ...change } = {}) {
    const { id, merchantId: _merchant, status: _status, amountBaseUnits: _quoted, recipientWallet: _wallet, ...rest } = payment;
    const rawBody = JSON.stringify({ event: 'payment.paid', orderId: id, itemName: 'Simulated item', transactionEvidence: null, customerEmail: null, originSite: null, ...rest, ...change });
    const t = String(Math.floor(at / 1000)), sign = (message) => createHmac('sha256', secret).update(message).digest('hex');
    const all = { t, v1: sign(`${t}.${rawBody}`), v2: sign(`${t}.payment.paid.${delivery}.${rawBody}`) };
    return { rawBody, headers: { 'x-nervixpay-event': 'payment.paid', 'x-nervixpay-delivery': delivery, 'x-nervixpay-signature': parts.map((name) => `${name}=${all[name]}`).join(',') } };
  }

  /** A notice in the operator's own format, signed with the operator's webhook secret. */
  function operatorNotice(event, secret, { at = Date.now() } = {}) {
    const rawBody = JSON.stringify(event), stamp = String(Math.floor(at / 1000));
    return { rawBody, headers: { 'x-nervixpay-timestamp': stamp, 'x-nervixpay-signature': createHmac('sha256', secret).update(`${stamp}.${rawBody}`).digest('hex') } };
  }

  const publicPayment = ({ merchantId: _merchant, ...payment }) => payment;
  const expiresAt = () => new Date(Date.now() + 7 * 24 * HOUR).toISOString();

  function answer(method, url, body, bearer) {
    const path = url.pathname;
    if (path === '/api/agent/device/request') {
      if (!merchants.has(body.merchantId)) return [404, { error: { code: 'merchant_not_found' } }];
      const deviceCode = `sim-device-${randomUUID()}`;
      devices.set(deviceCode, body);
      return [200, { deviceCode, userCode: 'SIMU-LATE', verificationUri: 'https://nervixpay.live/integrations', expiresAt: new Date(Date.now() + 600_000).toISOString(), interval: 5, mode: body.mode, scopes: SCOPES }];
    }
    if (path === '/api/agent/device/token') {
      const asked = devices.get(body.deviceCode);
      if (!asked) return [400, { error: { code: 'invalid_device_code' } }];
      devices.delete(body.deviceCode);
      const credentialId = randomUUID(), accessToken = `nvp.${credentialId}.${randomBytes(32).toString('base64url')}`;
      tokens.set(accessToken, { merchantId: asked.merchantId, credentialId });
      return [200, { credentialId, accessToken, merchantId: asked.merchantId, mode: asked.mode, scopes: SCOPES, expiresAt: expiresAt() }];
    }
    const access = tokens.get(bearer);
    if (!access) return [401, { error: { code: 'token_revoked' } }];
    const own = (item) => item?.merchantId === access.merchantId;
    if (path === '/api/v1/credential' && method === 'DELETE') { tokens.delete(bearer); return [200, { ok: true }]; }
    if (path === '/api/v1/verify') {
      return [200, { merchant: { id: access.merchantId, onboardingCompleted: true, blocked: false }, credential: { id: access.credentialId, mode, scopes: SCOPES, expiresAt: expiresAt() } }];
    }
    if (path === '/api/v1/payment-links' && method === 'GET') {
      return [200, { items: [...links.values()].filter((link) => own(link) && (!url.searchParams.has('id') || link.id === url.searchParams.get('id'))) }];
    }
    if (path === '/api/v1/payment-links') {
      if (!Array.isArray(body.prices) || !body.prices.length) return [422, { error: { code: 'invalid_prices' } }];
      return [200, { paymentLink: addLink(access.merchantId, body) }];
    }
    const [, linkId, clearance] = path.match(/^\/api\/v1\/payment-links\/([^/]+)(\/clearance)?$/) || [];
    if (linkId) {
      const link = links.get(linkId);
      if (!own(link)) return [404, { error: { code: 'not_found' } }];
      if (!clearance) { Object.assign(link, { active: body.active }); return [200, { paymentLink: link }]; }
      link.active = false;
      const paid = payments.find((payment) => payment.paymentLinkId === linkId && payment.status === 'paid');
      return [200, { clearance: { paymentLinkId: linkId, merchantId: link.merchantId, mode, status: paid ? 'paid' : 'terminal_unpaid', paymentId: paid?.id } }];
    }
    if (path === '/api/v1/payments') {
      const reference = url.searchParams.get('customerReference');
      const listed = payments.filter((payment) => own(payment) && (reference === null || payment.customerReference === reference));
      return [200, { items: listed.slice(0, Number(url.searchParams.get('limit')) || 100).map(publicPayment) }];
    }
    const payment = payments.find((item) => own(item) && path === `/api/v1/payments/${item.id}`);
    return payment ? [200, { payment: publicPayment(payment) }] : [404, { error: { code: 'not_found' } }];
  }

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://simulator');
    requests.push({ method: req.method, path: url.pathname + url.search });
    const now = trouble?.when(req.method, url.pathname) ? trouble.kind : null;
    if (now === 'down') return req.socket.destroy();
    if (now === 'error') { res.writeHead(503).end('{}'); return; }
    if (now === 'silent') return; // Accepts the request and never answers.
    let status, body;
    try { [status, body] = answer(req.method, url, raw ? JSON.parse(raw) : null, (req.headers.authorization || '').replace(/^Bearer /, '')); }
    catch { [status, body] = [400, { error: { code: 'bad_request' } }]; }
    if (now === 'lost reply') return req.socket.destroy(); // It did the work, but the answer never arrives.
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    origin: `http://127.0.0.1:${server.address().port}`, links, payments, requests, addMerchant, addLink, pay, notice, operatorNotice,
    /** Make matching requests fail: 'down', 'error', 'silent' or 'lost reply'. Without a match, all of them. */
    break: (kind, when = () => true) => { trouble = { kind, when }; },
    repair: () => { trouble = null; },
    stop: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}
