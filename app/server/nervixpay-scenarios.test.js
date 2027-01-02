// SPDX-License-Identifier: AGPL-3.0-only
// NervixPay payments from checkout to refund, on a real server with invented data and a simulated NervixPay.
// Nothing here reaches the internet. See docs/PAYMENT-TESTING.md.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createMarketplaceAutomation } from './marketplace-automation.js';
import { createMarketplaceCommerce } from './marketplace-commerce.js';
import { sleep } from './test-helpers.js';
import { CLUB_FEE_CENTS, OPERATOR_SECRET, openShop } from '../tools/nervixpay-sim/kit.mjs';

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const COMMISSION_CENTS = -200; // 20% of the $10 product
let shop, club, market, chips, sim;

before(async () => { shop = await openShop(); ({ club, market, chips, sim } = shop); });
after(async () => {
  const refused = shop.refused();
  await shop.close();
  assert.deepEqual(refused, [], 'the server never tried to leave this computer');
});

const is = (reply, status) => assert.equal(reply.status, status, JSON.stringify(reply.data));
const newClubOrder = async () => club.order(await shop.signUp());
const newSale = async () => market.order(await shop.signUp());
const newChips = async () => chips.order(await shop.signUp());
const noClubAccess = async (order) => { assert.equal(await club.member(order.player), false); assert.equal(club.receipts(order).length, 0); };
const notSold = (order) => { assert.equal(market.access(order), 0); assert.equal(market.commission(order), 0); };
const soldOnce = (order) => { assert.equal(market.status(order), 'paid'); assert.equal(market.access(order), 1); assert.equal(market.commission(order), COMMISSION_CENTS); };

// ── A normal payment ─────────────────────────────────────────────────────────

test('normal: a paid club entry opens the club', async () => {
  const order = await newClubOrder();
  await noClubAccess(order);
  is(await club.verify(order, club.pay(order)), 200);
  assert.equal(await club.member(order.player), true);
  assert.equal(club.receipts(order).length, 1);
});

test('normal: a club payment is found without the player coming back', async () => {
  const order = await newClubOrder();
  club.pay(order);
  assert.equal((await shop.reconcile()).clubSettled, 1);
  assert.equal(await club.member(order.player), true);
});

test('normal: a creator sale is delivered by a signed notice', async () => {
  const order = await newSale();
  notSold(order);
  is(await shop.notify(sim.notice(market.pay(order))), 200);
  soldOnce(order);
});

test('normal: a creator sale is delivered by the regular check when no notice arrives', async () => {
  const order = await newSale();
  market.pay(order);
  assert.equal((await shop.reconcile()).creatorSettled, 1);
  soldOnce(order);
});

test('normal: a top-up recorded by an administrator adds service credits', async () => {
  const user = await shop.signUp();
  is(await shop.credit(user, 1000, `nervixpay:${randomUUID()}`), 200);
  assert.equal(shop.serviceCredits(user), 1000);
});

test('normal: a signed operator notice adds service credits', async () => {
  const user = await shop.signUp();
  is(await shop.notify(sim.operatorNotice({ type: 'credits.organizer.topup', userId: user.id, amountCents: 1000, paymentId: randomUUID() }, OPERATOR_SECRET)), 200);
  assert.equal(shop.serviceCredits(user), 1000);
});

test('normal: paid Cash Chips move from the organizer to the player and none are created', async () => {
  const total = chips.total(), order = await newChips();
  is(await chips.verify(order, chips.pay(order)), 200);
  assert.equal(chips.state(order), 'paid');
  assert.equal(chips.balance(order.player), 1000);
  assert.equal(chips.total(), total);
});

// ── The same message twice ───────────────────────────────────────────────────

test('twice: checking one club payment many times at once counts it once', async () => {
  const order = await newClubOrder(), payment = club.pay(order), credit = shop.spendable(shop.host);
  const replies = await Promise.all([...Array(8).fill().map(() => club.verify(order, payment)), shop.reconcile(), shop.reconcile()]);
  for (const reply of replies.slice(0, 8)) is(reply, 200);
  assert.equal(club.receipts(order).length, 1);
  // $5 less the creator's 20% and the platform's 20% of the rest, plus the $1 first-entry bonus.
  assert.equal(shop.spendable(shop.host) - credit, 320 + 100);
});

test('twice: repeated notices and the regular check sell a product once', async () => {
  const order = await newSale(), notice = sim.notice(market.pay(order));
  const replies = await Promise.all([...Array(6).fill().map(() => shop.notify(notice)), shop.reconcile()]);
  for (const reply of replies.slice(0, 6)) is(reply, 200);
  is(await shop.notify(notice), 200);
  soldOnce(order);
  assert.deepEqual(await market.unmatched(order), []);
});

test('twice: the same top-up reference is credited once, by hand and by notice', async () => {
  const user = await shop.signUp(), reference = `nervixpay:${randomUUID()}`;
  for (const reply of await Promise.all(Array(6).fill().map(() => shop.credit(user, 1000, reference)))) is(reply, 200);
  is(await shop.notify(sim.operatorNotice({ type: 'credits.organizer.topup', userId: user.id, amountCents: 1000, paymentId: reference }, OPERATOR_SECRET)), 200);
  assert.equal(shop.serviceCredits(user), 1000);
});

test('twice: checking one Cash Chips payment again moves nothing more', async () => {
  const order = await newChips(), payment = chips.pay(order);
  for (const reply of await Promise.all([chips.verify(order, payment), chips.verify(order, payment)])) assert.ok([200, 409].includes(reply.status), JSON.stringify(reply.data));
  is(await chips.verify(order, payment), 200);
  assert.equal(chips.balance(order.player), 1000);
});

test('twice: paying one checkout two times is kept for a refund, not counted again', async () => {
  const entry = await newClubOrder();
  club.pay(entry, { paidAt: Date.now() - 1 }); club.pay(entry);
  const sale = await newSale(), first = market.pay(sale), second = market.pay(sale);
  await shop.notify(sim.notice(first));
  is(await shop.notify(sim.notice(second)), 409);
  await shop.reconcile();
  assert.equal(club.receipts(entry).length, 1);
  assert.deepEqual(club.reviews(entry).map((row) => row.problem), ['second_payment']);
  soldOnce(sale);
  assert.deepEqual((await market.unmatched(sale)).map((row) => [row.payment_id, row.problem]), [[second.id, 'second_payment']]);
});

// ── Messages out of order ────────────────────────────────────────────────────

test('order: a notice that arrives after the regular check changes nothing', async () => {
  const order = await newSale(), payment = market.pay(order);
  await shop.reconcile();
  soldOnce(order);
  is(await shop.notify(sim.notice(payment)), 200);
  soldOnce(order);
});

test('order: a late repeat after a refund does not give the product back', async () => {
  const order = await newSale(), notice = sim.notice(market.pay(order));
  await shop.notify(notice);
  is(await market.refund(order, `0xrefund-${order.id}`), 200);
  const repeat = await shop.notify(notice);
  is(repeat, 200);
  assert.equal(repeat.data.settled, false);
  assert.equal(market.status(order), 'refunded');
  assert.equal(market.access(order), 0);
  assert.equal(market.commission(order), 0);
});

test('order: a wrong payment first and the right one later still delivers once', async () => {
  const entry = await newClubOrder(), sale = await newSale();
  club.pay(entry, { cents: 100, paidAt: Date.now() - 1 }); market.pay(sale, { cents: 100 });
  await shop.reconcile();
  await noClubAccess(entry); notSold(sale);
  is(await club.verify(entry, club.pay(entry)), 200);
  is(await shop.notify(sim.notice(market.pay(sale))), 200);
  assert.equal(club.receipts(entry).length, 1);
  soldOnce(sale);
  assert.deepEqual(club.reviews(entry).map((row) => row.problem), ['wrong_payment']);
  assert.equal((await market.unmatched(sale)).length, 1);
});

test('order: two buyers whose notices arrive the other way round each get their own', async () => {
  const one = await newSale(), two = await newSale(), first = market.pay(one), second = market.pay(two);
  await shop.notify(sim.notice(second));
  notSold(one); soldOnce(two);
  await shop.notify(sim.notice(first));
  soldOnce(one); soldOnce(two);
});

// ── Late and expired ─────────────────────────────────────────────────────────

test('late: money sent after the checkout ended is kept for a refund and gives no access', async () => {
  const entry = await newClubOrder(), sale = await newSale();
  club.age(entry, DAY + MINUTE); market.age(sale, 16 * MINUTE);
  is(await club.verify(entry, club.pay(entry)), 409);
  is(await shop.notify(sim.notice(market.pay(sale))), 200);
  assert.equal(await club.member(entry.player), false);
  assert.equal(await club.status(entry), 'refund_required');
  assert.equal(market.status(sale), 'payment_review');
  notSold(sale);
  is(await market.refund(sale, `0xrefund-${sale.id}`), 200);
  assert.equal(market.status(sale), 'refunded');
});

test('late: money sent in time still counts when the news arrives after the checkout ended', async () => {
  const entry = await newClubOrder(), sale = await newSale();
  club.age(entry, DAY + MINUTE); market.age(sale, 16 * MINUTE);
  is(await club.verify(entry, club.pay(entry, { paidAt: Date.now() - 5 * MINUTE })), 200);
  is(await shop.notify(sim.notice(market.pay(sale, { paidAt: Date.now() - 5 * MINUTE }))), 200);
  assert.equal(await club.member(entry.player), true);
  soldOnce(sale);
});

test('late: a payment page paid days after its order ended is kept for a refund', async () => {
  const sale = await newSale(), refunded = await newSale();
  is(await shop.notify(sim.notice(market.pay(refunded))), 200);
  is(await market.refund(refunded, `0xrefund-${refunded.id}`), 200);
  for (const order of [sale, refunded]) { market.age(order, 40 * DAY); market.pay(order); }
  await shop.reconcile(); await shop.reconcile();
  assert.equal(market.status(sale), 'payment_review'); notSold(sale);
  assert.equal(market.status(refunded), 'refunded'); notSold(refunded);
  assert.deepEqual((await market.unmatched(refunded)).map((row) => row.problem), ['second_payment']);
  is(await market.refund(sale, `0xrefund-${sale.id}`), 200);
  assert.equal(market.status(sale), 'refunded');
});

test('late: a payment made in time but first seen days later waits for an administrator', async () => {
  const sale = await newSale(), wrong = await newSale();
  market.age(sale, 3 * DAY); market.age(wrong, 3 * DAY);
  const payment = market.pay(sale, { paidAt: Date.now() - 3 * DAY + MINUTE });
  market.pay(wrong, { paidAt: Date.now() - 3 * DAY + MINUTE, amountReceivedBaseUnits: '5000000' });
  await shop.reconcile(); await shop.reconcile();
  notSold(sale); notSold(wrong);
  assert.deepEqual((await market.unmatched(sale)).map((row) => [row.payment_id, row.problem]), [[payment.id, 'seen_late']]);
  assert.deepEqual((await market.unmatched(wrong)).map((row) => row.problem), ['wrong_payment']);
});

test('late: the regular check looks at long-ended orders every five minutes, not every time', async () => {
  const sale = await newSale();
  market.age(sale, 3 * DAY);
  let time = Date.now(), reads = 0;
  const merchant = shop.creatorMerchant.id, reader = createMarketplaceAutomation({ db: shop.db, commerce: createMarketplaceCommerce({ db: shop.db }),
    receiptMerchant: merchant, resolvePublisherConnection: () => ({ merchantId: merchant, token: 'fixture' }), now: () => time,
    fetchImpl: async () => { reads++; return Response.json({ items: [] }); } });
  // Orders of the other scenarios are still open now, but not two days later.
  time += 2 * DAY;
  await reader.reconcileCreatorPayments(); await reader.reconcileCreatorPayments();
  assert.equal(reads, 1);
  time += 5 * MINUTE;
  await reader.reconcileCreatorPayments();
  assert.equal(reads, 2);
});

test('late: a checkout nobody paid gives nothing', async () => {
  const entry = await newClubOrder(), sale = await newSale();
  for (const status of ['pending', 'expired', 'failed']) { club.pay(entry, { status }); market.pay(sale, { status }); }
  await shop.reconcile();
  for (const payment of sim.payments.filter((item) => item.customerReference === entry.reference)) is(await club.verify(entry, payment), 409);
  await noClubAccess(entry); notSold(sale);
  assert.deepEqual(club.reviews(entry), []);
});

// ── Too little and too much ──────────────────────────────────────────────────

test('underpaid: one cent less delivers nothing anywhere, and the money is not lost from sight', async () => {
  const entry = await newClubOrder(), sale = await newSale(), order = await newChips();
  const entryPayment = club.pay(entry, { cents: CLUB_FEE_CENTS - 1, suffix: 0 });
  is(await club.verify(entry, entryPayment), 409);
  is(await shop.notify(sim.notice(market.pay(sale, { cents: 999, suffix: 0 }))), 409);
  is(await chips.verify(order, chips.pay(order, { cents: 699, suffix: 0 })), 409);
  await shop.reconcile();
  await noClubAccess(entry); notSold(sale);
  assert.equal(chips.state(order), 'offered'); assert.equal(chips.balance(order.player), 0);
  assert.deepEqual(club.reviews(entry).map((row) => row.provider_order_id), [entryPayment.id]);
  assert.equal(await club.status(entry), 'payment_review');
  assert.equal((await market.unmatched(sale)).length, 1);
});

test('overpaid: a club entry opens and the extra becomes a coupon of the player', async () => {
  const order = await newClubOrder();
  is(await club.verify(order, club.pay(order, { cents: CLUB_FEE_CENTS + 300 })), 200);
  assert.equal(await club.member(order.player), true);
  assert.deepEqual(shop.db.prepare('SELECT user_id,issued_cents FROM club_coupons WHERE source_order=?').all(order.id).map((row) => ({ ...row })), [{ user_id: order.player.id, issued_cents: 300 }]);
});

test('overpaid: a creator sale is not delivered and waits for a refund', async () => {
  const order = await newSale();
  is(await shop.notify(sim.notice(market.pay(order, { cents: 1200 }))), 409);
  notSold(order);
  assert.deepEqual((await market.unmatched(order)).map((row) => row.received_cents), [1200]);
});

test('overpaid: Cash Chips are delivered at the price and the extra is noted for the organizer', async () => {
  const order = await newChips();
  is(await chips.verify(order, chips.pay(order, { cents: 900 })), 200);
  assert.equal(chips.balance(order.player), 1000);
  assert.deepEqual(chips.reviews(order).map((row) => [row.problem, row.extra_cents]), [['overpaid', 200]]);
});

// ── Wrong coin or network ────────────────────────────────────────────────────

test('wrong coin: a sale or entry paid in a coin or network not asked for is not delivered', async () => {
  for (const [network, token] of [['bnb', 'USDC'], ['bnb', 'USDT']]) {
    const sale = await newSale();
    is(await shop.notify(sim.notice(market.pay(sale, { network, token }))), 409);
    notSold(sale);
    assert.equal((await market.unmatched(sale)).length, 1, `${token} on ${network} is kept for a refund`);
  }
  for (const change of [{ network: 'base' }, { network: 'ethereum' }, { currencyToken: 'DAI' }, { currencyToken: 'USDT' }]) {
    const entry = await newClubOrder(), order = await newChips();
    is(await club.verify(entry, club.pay(entry, change)), 409);
    is(await chips.verify(order, chips.pay(order, change)), 409);
    await noClubAccess(entry);
    assert.equal(chips.balance(order.player), 0);
    await shop.reconcile();
    assert.equal(club.reviews(entry).length, 1);
  }
});

// ── Signatures ───────────────────────────────────────────────────────────────

test('signature: missing, wrong, old, reused and edited signatures are all refused', async () => {
  const order = await newSale(), payment = market.pay(order), good = sim.notice(payment), user = await shop.signUp();
  const event = { type: 'credits.organizer.topup', userId: user.id, amountCents: 5000, paymentId: randomUUID() };
  const operator = sim.operatorNotice(event, OPERATOR_SECRET);
  const refused = [
    { ...good, headers: {} },
    { ...good, headers: { 'x-nervixpay-signature': '' } },
    { ...good, headers: { ...good.headers, 'x-nervixpay-signature': good.headers['x-nervixpay-signature'].replace(/.$/, (last) => (last === '0' ? '1' : '0')) } },
    { ...good, headers: { ...good.headers, 'x-nervixpay-signature': 't=now,v1=abc' } },
    { ...good, headers: { ...good.headers, 'x-nervixpay-delivery': randomUUID() } },
    { ...good, headers: { ...good.headers, 'x-nervixpay-event': 'payment.other' } },
    sim.notice(payment, { parts: ['t'] }),
    sim.notice(payment, { parts: ['v1', 'v2'] }),
    sim.notice(payment, { secret: 'someone-elses-secret' }),
    sim.notice(payment, { secret: OPERATOR_SECRET }),
    sim.notice(payment, { secret: shop.clubMerchant.secret }),
    sim.notice(payment, { at: Date.now() - 6 * MINUTE }),
    sim.notice(payment, { at: Date.now() + 6 * MINUTE }),
    { ...good, rawBody: good.rawBody.replace(order.id, randomUUID()) },
    { ...good, rawBody: `${good.rawBody} ` },
    { ...operator, headers: {} },
    { ...operator, rawBody: operator.rawBody.replace('5000', '9000') },
    sim.operatorNotice(event, shop.creatorMerchant.secret),
    sim.operatorNotice(event, OPERATOR_SECRET, { at: Date.now() - 6 * MINUTE }),
  ];
  for (const [index, notice] of refused.entries()) assert.equal((await shop.notify(notice)).status, 401, `notice ${index}`);
  notSold(order);
  assert.equal(shop.serviceCredits(user), 0);
  is(await shop.notify(good), 200);
  soldOnce(order);
});

test('signature: the older form without v2 is still accepted', async () => {
  const order = await newSale();
  is(await shop.notify(sim.notice(market.pay(order), { parts: ['t', 'v1'] })), 200);
  soldOnce(order);
});

test('signature: a signed notice of a test payment is not money', async () => {
  const order = await newSale();
  is(await shop.notify(sim.notice(market.pay(order, { test: true }))), 400);
  await shop.reconcile();
  notSold(order);
  const entry = await newClubOrder();
  is(await club.verify(entry, club.pay(entry, { test: true })), 409);
  await noClubAccess(entry);
});

// ── References that belong to nobody, or to someone else ─────────────────────

test('unknown reference: a payment for no known order or account credits nobody', async () => {
  const sale = await newSale(), entry = await newClubOrder(), total = () => shop.db.prepare('SELECT SUM(balance_cents) n FROM organizer_billing_accounts').get().n;
  const credits = total();
  is(await shop.notify(sim.notice(market.pay(sale, { reference: randomUUID() }))), 409);
  is(await shop.notify(sim.notice(market.pay(sale, { reference: randomUUID() }), { paymentLinkId: randomUUID() })), 401);
  for (const reference of [null, 'club-entry:unknown', `openpoker:user:${entry.player.id}`]) is(await club.verify(entry, club.pay(entry, { reference })), 409);
  is(await shop.credit({ id: 999_999 }, 1000, `nervixpay:${randomUUID()}`), 403);
  is(await shop.notify(sim.operatorNotice({ type: 'credits.organizer.topup', userId: 999_999, amountCents: 1000, paymentId: randomUUID() }, OPERATOR_SECRET)), 403);
  await shop.reconcile();
  notSold(sale); await noClubAccess(entry);
  assert.equal(total(), credits);
});

test('unknown reference: nobody can claim another player\'s payment', async () => {
  const mine = await newClubOrder(), theirs = await newClubOrder(), payment = club.pay(mine);
  is(await club.verify(theirs, payment), 409);
  is(await club.verify({ ...mine, player: theirs.player }, payment), 404);
  await noClubAccess(theirs);
  is(await club.verify(mine, payment), 200);
});

// ── NervixPay down or slow ───────────────────────────────────────────────────

for (const kind of ['down', 'error', 'silent']) {
  test(`${kind}: nothing is delivered while NervixPay does not answer, and everything after it returns`, async () => {
    const entry = await newClubOrder(), sale = await newSale(), order = await newChips(), buyer = await shop.signUp();
    const entryPayment = club.pay(entry), chipPayment = chips.pay(order);
    market.pay(sale);
    sim.break(kind);
    try {
      assert.ok((await club.verify(entry, entryPayment)).status >= 500);
      assert.ok((await chips.verify(order, chipPayment)).status >= 500);
      is(await market.open(buyer), 503);
      const checked = await shop.reconcile();
      assert.equal(checked.creatorSettled + checked.clubSettled, 0);
    } finally { sim.repair(); }
    await noClubAccess(entry); notSold(sale); assert.equal(chips.balance(order.player), 0);
    assert.equal(shop.db.prepare("SELECT COUNT(*) n FROM marketplace_orders WHERE buyer_user_id=? AND status='awaiting_payment'").get(buyer.id).n, 0, 'the creator\'s credits are free again');
    await shop.reconcile();
    is(await club.verify(entry, entryPayment), 200);
    is(await chips.verify(order, chipPayment), 200);
    soldOnce(sale);
    is(await market.open(buyer), 200);
  });
}

test('lost reply: a checkout whose link was made but never confirmed can be started again', async () => {
  const buyer = await shop.signUp(), made = sim.links.size;
  sim.break('lost reply', (method, path) => method === 'POST' && path.endsWith('/payment-links'));
  try { is(await market.open(buyer), 503); } finally { sim.repair(); }
  assert.equal(sim.links.size, made + 1);
  const order = await market.order(buyer);
  is(await shop.notify(sim.notice(market.pay(order))), 200);
  soldOnce(order);
});

// ── Two administrators ───────────────────────────────────────────────────────

test('two administrators: one payment under one reference is credited once', async () => {
  const user = await shop.signUp(), reference = `nervixpay:${randomUUID()}`;
  for (const reply of await Promise.all([shop.credit(user, 1000, reference, 0), shop.credit(user, 1000, reference, 1)])) is(reply, 200);
  assert.equal(shop.serviceCredits(user), 1000);
  is(await shop.credit(user, 2500, reference, 1), 409);
  is(await shop.credit(await shop.signUp(), 1000, reference, 1), 409);
  const posted = () => shop.db.prepare("SELECT SUM(posted_delta_cents) n FROM marketplace_commission_ledger WHERE kind='confirmed_topup'").get().n;
  const start = posted(), commission = `nervixpay:${randomUUID()}`;
  for (const reply of await Promise.all([shop.fundCreator(500, commission, 0), shop.fundCreator(500, commission, 1)])) is(reply, 200);
  assert.equal(posted() - start, 500);
});

test('two administrators: one refund is recorded once, whoever confirms it', async () => {
  const entry = await newClubOrder(), sale = await newSale();
  await club.verify(entry, club.pay(entry)); await shop.notify(sim.notice(market.pay(sale)));
  assert.deepEqual((await Promise.all([club.refund(entry, {}, 0), club.refund(entry, { reference: '0xanother-refund' }, 1)])).map((reply) => reply.status).sort(), [200, 409]);
  assert.deepEqual((await Promise.all([market.refund(sale, '0xsale-refund', 0), market.refund(sale, '0xsale-refund-2', 1)])).map((reply) => reply.status).sort(), [200, 409]);
  assert.equal(shop.db.prepare('SELECT COUNT(*) n FROM club_entry_refunds WHERE order_id=?').get(entry.id).n, 1);
  assert.equal(market.commission(sale), 0);
  assert.equal(await club.member(entry.player), false);
});

test('two administrators: one top-up cannot be refunded twice', async () => {
  const user = await shop.signUp(), reference = `nervixpay:${randomUUID()}`, base = '/api/admin/marketplace/billing/refunds';
  await shop.credit(user, 1000, reference);
  const ask = (requestId, admin) => shop.admin(base, { userId: user.id, originalReference: reference, amountCents: 1000, requestId, reason: 'Payment test' }, admin);
  const requests = [randomUUID(), randomUUID()], replies = await Promise.all([ask(requests[0], 0), ask(requests[1], 1)]);
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409]);
  assert.equal(shop.serviceCredits(user), 0);
  const request = requests[replies.findIndex((reply) => reply.status === 200)];
  is(await shop.admin(`${base}/${request}/paid`, { externalReference: `0xsent-${user.id}` }, 0), 200);
  is(await shop.admin(`${base}/${request}/cancel`, { reason: 'Payment test' }, 1), 409);
  assert.equal(shop.serviceCredits(user), 0);
});

// ── Refunds ──────────────────────────────────────────────────────────────────

test('refund: a refunded entry ends access, and a repeat of the old payment does not restore it', async () => {
  const order = await newClubOrder(), payment = club.pay(order), start = shop.spendable(shop.host);
  await club.verify(order, payment);
  is(await club.refund(order), 200);
  is(await club.verify(order, payment), 409);
  await shop.reconcile();
  assert.equal(await club.member(order.player), false);
  assert.equal(shop.spendable(shop.host), start, 'the organizer keeps nothing of a refunded entry');
});

test('refund: a second payment after the refund is kept for review', async () => {
  const entry = await newClubOrder();
  await club.verify(entry, club.pay(entry, { paidAt: Date.now() - 1 }));
  is(await club.refund(entry), 200);
  club.pay(entry);
  await shop.reconcile();
  assert.equal(await club.member(entry.player), false);
  assert.deepEqual(club.reviews(entry).map((row) => row.problem), ['second_payment']);
});

test('refund: Cash Chips of an unpaid checkout go back once, and those of a paid one are delivered', async () => {
  const unpaid = await newChips(), paid = await newChips(), total = chips.total();
  chips.pay(paid);
  const cancel = (order) => shop.srv.post(`/api/marketplace/chips/funding/${order.id}/cancel`, { token: shop.host.token, body: {} });
  const held = chips.balance(shop.host);
  is(await cancel(unpaid), 200); is(await cancel(unpaid), 200);
  assert.equal(chips.balance(shop.host), held + 1000);
  is(await cancel(paid), 200);
  assert.equal(chips.balance(paid.player), 1000);
  assert.equal(chips.total(), total);
});

test('refund: tournaments cancelled before the entry that paid for them is refunded leave nothing behind', async () => {
  const host = shop.host, start = shop.spendable(host), order = await newClubOrder();
  await club.verify(order, club.pay(order));
  await shop.credit(host, 1500, `nervixpay:${randomUUID()}`);
  const events = [];
  for (let i = 0; i < 3; i++) events.push(await shop.events.create());
  for (const id of events) await shop.events.cancel(id);
  is(await club.refund(order), 200);
  assert.equal(shop.spendable(host), start + 1500);
});

// ── A restart half way ───────────────────────────────────────────────────────

test('restart: payments made while the server was off are delivered once', async () => {
  const entry = await newClubOrder(), sale = await newSale(), order = await newChips();
  await shop.restart();
  await noClubAccess(entry); notSold(sale);
  const chipPayment = chips.pay(order), entryPayment = club.pay(entry);
  market.pay(sale);
  await shop.reconcile();
  await shop.restart();
  await shop.reconcile();
  is(await club.verify(entry, entryPayment), 200);
  is(await chips.verify(order, chipPayment), 200);
  assert.equal(club.receipts(entry).length, 1); soldOnce(sale); assert.equal(chips.balance(order.player), 1000);
});

test('restart: a server killed while it handles a payment never counts it twice or half', async () => {
  for (const wait of [0, 1, 2, 4, 8]) {
    const entry = await newClubOrder(), sale = await newSale(), user = await shop.signUp(), reference = `nervixpay:${randomUUID()}`;
    const payment = club.pay(entry), notice = sim.notice(market.pay(sale)), before = shop.spendable(shop.host);
    const work = Promise.allSettled([club.verify(entry, payment), shop.notify(notice), shop.credit(user, 1000, reference)]);
    await sleep(wait);
    await shop.restart();
    await work;
    // Each record is complete or absent, never in between.
    assert.equal(market.access(sale) === 1, market.commission(sale) === COMMISSION_CENTS);
    assert.equal(await club.member(entry.player), club.receipts(entry).length === 1);
    is(await club.verify(entry, payment), 200); is(await shop.notify(notice), 200); is(await shop.credit(user, 1000, reference), 200);
    soldOnce(sale);
    assert.equal(club.receipts(entry).length, 1);
    assert.equal(shop.spendable(shop.host) - before, 320 + 100);
    assert.equal(shop.serviceCredits(user), 1000);
  }
});
