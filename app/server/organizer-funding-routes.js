// SPDX-License-Identifier: AGPL-3.0-only
import {organizerSettlement} from './club-settlement.js';
import { refusePlayerChipSale } from './player-chip-sales.js';
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) fail('Unexpected request field.');
  return body;
}

export function createOrganizerFundingRoutes({ db, funding, providers, mode, playerSales = false, requireUser, readBody, json, limiter }) {
  const pending = new Set();
  return async (req, res, url) => {
    const base = '/api/marketplace/chips/funding';
    if (url.pathname !== base && !url.pathname.startsWith(base + '/')) return false;
    const user = requireUser(req, res); if (!user) return true;
    if (url.pathname === base && req.method === 'GET') {
      json(res, 200, { requests: funding.list(user.id), reviews: funding.paymentReviews?.(user.id) ?? [], enabled: mode === 'enforce', playerSales }); return true;
    }
    if (url.pathname === base+'/settlement' && req.method === 'GET') {
      res.setHeader('Cache-Control','private, no-store');
      if(!funding.clubs(user.id).some(c=>c.id===user.id)) fail('Active organiser required.',403);
      json(res,200,organizerSettlement(db,user.id,process.env.DANGG_SETTLEMENT_PACKET)); return true;
    }
    if (url.pathname === base+'/clubs' && req.method === 'GET') { json(res,200,{clubs:funding.clubs(user.id),playerSales}); return true; }
    if (req.method !== 'POST') fail('Method not allowed.', 405);
    if (mode !== 'enforce') fail('Organizer Cash Chips are not active.', 409);
    if (limiter) {
      if (limiter.isBlocked(user.id)) fail('Too many requests. Try again shortly.', 429);
      limiter.record(user.id);
    }
    if (url.pathname === base+'/price') {
      if (!playerSales) refusePlayerChipSale('sale');
      const body=fields(await readBody(req),['cents']);
      json(res,200,funding.setPrice(user.id,body.cents)); return true;
    }
    if (url.pathname === base) {
      const body = fields(await readBody(req), ['organizerId', 'amount', 'key', 'expectedCents']);
      json(res, 200, funding.create({ ...body, userId: user.id })); return true;
    }
    const reviewed = url.pathname.slice(base.length).match(/^\/reviews\/([0-9a-f-]{36})$/i);
    if (reviewed) {
      const body = fields(await readBody(req), ['resolution', 'reference']);
      json(res, 200, funding.closePaymentReview({ ...body, organizerId: user.id, paymentId: reviewed[1] })); return true;
    }
    const match = url.pathname.slice(base.length).match(/^\/([^/]+)\/(credit|offer|reject|verify|cancel)$/);
    if (!match) fail('Request not found.', 404);
    let id;
    try { id = decodeURIComponent(match[1]); } catch { fail('Invalid request identifier.'); }
    const action = match[2];
    if (pending.has(id)) fail('This funding request is being updated. Retry shortly.',409);
    pending.add(id);
    try {
    const row = funding.get(user.id, id);
    if (!row) fail('Request not found.', 404);
    const body = fields(await readBody(req), action === 'offer' ? ['feeCents'] : action === 'verify' ? ['paymentId'] : []);
    if (action === 'cancel') {
      if (row.organizerId !== user.id) fail('Only the owning organizer may cancel.',403);
      if (row.state === 'paid') { json(res,200,row); return true; }
      if (row.state === 'rejected') { json(res,200,funding.cancel({userId:user.id,id})); return true; }
      if (row.state !== 'offered') fail('Only unpaid offers can be cancelled.',409);
      const provider = providers.forOrganizer(row.organizerId);
      if (typeof provider.clearance !== 'function') {
        if (!row.checkoutDisabled) {
          const paymentLinkId = await provider.disableLink(row, db);
          funding.markCheckoutDisabled({ userId: user.id, id, paymentLinkId });
        }
        fail('Checkout disabled; chips remain reserved pending payment reconciliation.', 409);
      }
      const clearance = await provider.clearance(row, db);
      if (!clearance || !['terminal_unpaid', 'pending', 'paid'].includes(clearance.status)) fail('Provider returned an unrecognized payment state.', 503);
      funding.markCheckoutDisabled({ userId: user.id, id, paymentLinkId: clearance.paymentLinkId });
      if (clearance.status === 'paid') {
        const payment = await provider.payment(clearance.paymentId);
        if (payment?.id !== clearance.paymentId) fail('Payment does not match clearance.', 503);
        json(res,200,funding.settle({ userId:user.id,id,payment })); return true;
      }
      if (clearance.status === 'pending') fail('Checkout disabled; chips remain reserved pending payment reconciliation.', 409);
      json(res, 200, funding.cancel({ userId: user.id, id, providerClearance: clearance })); return true;
    }
    if (action === 'credit' || action === 'reject') {
      json(res, 200, funding[action]({ userId: user.id, id })); return true;
    }
    if (action === 'offer' && row.organizerId !== user.id) fail('Only the owning organizer may offer a price.', 403);
    // An offer made earlier may still get its link, so its reserved chips can be paid for or returned.
    if (action === 'offer' && !playerSales && row.state !== 'offered') refusePlayerChipSale('sale');
    if (action === 'offer' && row.checkoutDisabled) fail('Checkout disabled; chips remain reserved.',409);
    const provider = providers.forOrganizer(row.organizerId);
    if (!await provider.ready()) fail('This organizer has not connected a verified NervixPay merchant. Ask the operator to configure the connection.', 503);
    if (action === 'offer') {
      const reserved = funding.offer({ userId: user.id, id, feeCents: body.feeCents, startCheckout: true });
      const paymentLinkId = await provider.linkForRequest(db, reserved);
      json(res, 200, funding.attachLink({ userId: user.id, id, paymentLinkId }));
    } else {
      const payment = await provider.payment(body.paymentId);
      json(res, 200, funding.settle({ userId: user.id, id, payment }));
    }
    return true;
    } finally { pending.delete(id); }
  };
}
