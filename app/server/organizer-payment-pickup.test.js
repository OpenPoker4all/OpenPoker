// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { createOrganizerChips } from './organizer-chips.js';
import { createOrganizerFunding } from './organizer-funding.js';
import { createOrganizerFundingRoutes } from './organizer-funding-routes.js';
import { createOrganizerSessionCredit } from './organizer-session-credit.js';
import { pickUpOrganizerPayments } from './organizer-payment-pickup.js';

const OWNER = 1, PLAYER = 2, OTHER_OWNER = 4;
const CENT = 10n ** 16n;
const RECENT = 100; // How many payments the merchant's list returns.

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,nick TEXT,banned INTEGER DEFAULT 0,deleted_at TEXT,login TEXT NOT NULL DEFAULT 'member');
    INSERT INTO users(id,nick) VALUES (${OWNER},'Owner'),(${PLAYER},'Player'),(3,'Stranger'),(${OTHER_OWNER},'Other owner');
    CREATE TABLE organizer_billing_memberships(user_id INTEGER,role TEXT,active INTEGER,expires_at TEXT,PRIMARY KEY(user_id,role));
    INSERT INTO organizer_billing_memberships VALUES (${OWNER},'organizer',1,'2099-01-01T00:00:00.000Z'),(${OTHER_OWNER},'organizer',1,'2099-01-01T00:00:00.000Z');
    CREATE TABLE organizer_billing_accounts(user_id INTEGER PRIMARY KEY,balance_cents INTEGER NOT NULL);
    CREATE TABLE organizer_club_members(organizer_id INTEGER,user_id INTEGER,status TEXT,message TEXT,created_at TEXT,updated_at TEXT,PRIMARY KEY(organizer_id,user_id));
    INSERT INTO organizer_club_members VALUES (${OWNER},${PLAYER},'approved','','',''),(${OTHER_OWNER},${PLAYER},'approved','','','');`);
  let time = Date.parse('2026-12-26T12:00:00Z');
  const now = () => time;
  const chips = createOrganizerChips({ db, now });
  for (const id of [OWNER, OTHER_OWNER]) db.prepare('INSERT INTO organizer_chip_accounts VALUES (?,?,?)').run(id, `wallet:${id}`, 100_000);
  const funding = createOrganizerFunding({ db, chips, now });
  const sessionCredit = createOrganizerSessionCredit({ db, chips, funding, now });
  const payments = new Map([[OWNER, []], [OTHER_OWNER, []]]);
  const down = new Set();
  const asked = [], whileAsking = { fn: null };
  const providers = { forOrganizer: (id) => ({
    ready: async () => true,
    recentPayments: async () => { asked.push(Number(id)); if (down.has(Number(id))) throw new Error('unreachable'); whileAsking.fn?.(); return payments.get(Number(id)).slice(-RECENT); },
    paymentsFor: async (reference) => payments.get(Number(id)).filter((p) => p.customerReference === reference),
    payment: async (paymentId) => { const found = payments.get(Number(id)).find((p) => p.id === paymentId); if (!found) throw new Error('not found'); return found; },
  }) };
  const balance = (owner, key) => db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner, key)?.balance || 0;
  let n = 0;
  return {
    db, funding, sessionCredit, payments, down, asked, whileAsking, wait: (ms) => { time += ms; },
    offer(owner = OWNER, amount = 20_000, feeCents = 2500) {
      const row = funding.create({ userId: PLAYER, organizerId: owner, amount, key: `key-${++n}` });
      funding.offer({ userId: owner, id: row.id, feeCents });
      return funding.attachLink({ userId: owner, id: row.id, paymentLinkId: randomUUID() });
    },
    pay(owner, row, cents, change = {}) {
      const payment = { id: randomUUID(), status: 'paid', test: false, customerReference: row.reference, paymentLinkId: row.paymentLinkId,
        network: 'bnb', currencyToken: 'USDC', amountBaseUnits: String(BigInt(row.dueCents ?? row.feeCents) * CENT), amountReceivedBaseUnits: String(BigInt(cents) * CENT),
        transactionId: `0xtx-${++n}`, paidAt: new Date(time).toISOString(), recipientWallet: '0xmerchant', ...change };
      payments.get(owner).push(payment);
      return payment;
    },
    pickUp: () => pickUpOrganizerPayments({ db, funding, sessionCredit, providers, now }),
    playerChips: (owner = OWNER) => balance(owner, `wallet:${PLAYER}`),
    reviews: (userId) => funding.paymentReviews(userId),
  };
}

test('a payment is delivered without anyone returning to the page, and only once', async () => {
  const f = fixture();
  const row = f.offer();
  assert.equal(await f.pickUp(), 0);
  f.pay(OWNER, row, 2500);
  assert.equal(await f.pickUp(), 1);
  assert.equal(f.playerChips(), 20_000);
  assert.equal(f.funding.get(PLAYER, row.id).state, 'paid');
  assert.equal(await f.pickUp(), 0);
  assert.equal(f.playerChips(), 20_000);
  assert.deepEqual(f.reviews(OWNER), []);
});

test('a payment is delivered even when many newer ones pushed it out of the merchant list before it was seen', async () => {
  const f = fixture();
  const row = f.offer();
  f.pay(OWNER, row, 2500);
  for (let n = 0; n < RECENT; n++) f.pay(OWNER, { reference: `other-${n}`, feeCents: 100 }, 100);
  assert.equal(await f.pickUp(), 1);
  assert.equal(f.playerChips(), 20_000);
  assert.equal(await f.pickUp(), 0);
});

test('paying more than the price delivers the chips and records the extra for the organizer to return', async () => {
  const f = fixture();
  const row = f.offer();
  const payment = f.pay(OWNER, row, 2600);
  assert.equal(await f.pickUp(), 1);
  assert.equal(f.playerChips(), 20_000);
  for (const userId of [OWNER, PLAYER]) {
    const [review] = f.reviews(userId);
    assert.equal(review.paymentId, payment.id);
    assert.equal(review.problem, 'overpaid');
    assert.equal(review.extraCents, 100);
  }
  assert.deepEqual(f.reviews(3), []);
  await f.pickUp();
  assert.equal(f.reviews(OWNER).length, 1);
});

test('a second payment and a payment in the wrong coin are recorded, never delivered', async () => {
  const f = fixture();
  const first = f.offer();
  f.pay(OWNER, first, 2500);
  await f.pickUp();
  const again = f.pay(OWNER, first, 2500);
  const second = f.offer();
  const wrong = f.pay(OWNER, second, 2500, { currencyToken: 'DAI' });
  assert.equal(await f.pickUp(), 0);
  assert.equal(f.playerChips(), 20_000);
  assert.deepEqual(new Map(f.reviews(OWNER).map((r) => [r.paymentId, r.problem])), new Map([[again.id, 'second_payment'], [wrong.id, 'wrong_payment']]));
});

test('unpaid, test and unrelated payments change nothing', async () => {
  const f = fixture();
  const row = f.offer();
  f.pay(OWNER, row, 2500, { status: 'pending' });
  f.pay(OWNER, row, 2500, { test: true });
  f.pay(OWNER, row, 2500, { customerReference: 'someone-else' });
  assert.equal(await f.pickUp(), 0);
  assert.equal(f.playerChips(), 0);
  assert.deepEqual(f.reviews(OWNER), []);
});

test('one organizer whose merchant cannot be reached does not hold up another', async () => {
  const f = fixture();
  f.offer(OWNER);
  const row = f.offer(OTHER_OWNER);
  f.down.add(OWNER);
  f.pay(OTHER_OWNER, row, 2500);
  assert.equal(await f.pickUp(), 1);
  assert.equal(f.playerChips(OTHER_OWNER), 20_000);
});

test('merchants with nothing to pay are not asked', async () => {
  const f = fixture();
  await f.pickUp();
  assert.deepEqual(f.asked, []);
  const row = f.offer();
  f.pay(OWNER, row, 2500);
  await f.pickUp();
  f.wait(25 * 60 * 60 * 1000);
  f.asked.length = 0;
  await f.pickUp();
  assert.deepEqual(f.asked, []);
});

test('chips that cannot be delivered yet are reported, then delivered when they can be', async () => {
  const f = fixture();
  const row = f.offer();
  f.pay(OWNER, row, 2500);
  f.db.prepare('UPDATE users SET banned=1 WHERE id=?').run(PLAYER);
  assert.equal(await f.pickUp(), 0);
  assert.equal(f.reviews(OWNER)[0].problem, 'not_delivered');
  f.db.prepare('UPDATE users SET banned=0 WHERE id=?').run(PLAYER);
  assert.equal(await f.pickUp(), 1);
  assert.equal(f.playerChips(), 20_000);
  assert.deepEqual(f.reviews(OWNER), []);
});

test('a payment verified by hand while the check is running does not mislabel the next one', async () => {
  const f = fixture();
  const row = f.offer();
  const first = f.pay(OWNER, row, 2500), second = f.pay(OWNER, row, 2500);
  f.whileAsking.fn = () => { f.whileAsking.fn = null; f.funding.settle({ userId: PLAYER, id: row.id, payment: first }); };
  await f.pickUp();
  assert.deepEqual(f.reviews(OWNER).map((r) => [r.paymentId, r.problem]), [[second.id, 'second_payment']]);
});

test('a payment waiting for delivery becomes a second payment once another one settles the request', async () => {
  const f = fixture();
  const row = f.offer();
  const waiting = f.pay(OWNER, row, 2500);
  f.db.prepare('UPDATE users SET banned=1 WHERE id=?').run(PLAYER);
  await f.pickUp();
  assert.equal(f.reviews(OWNER)[0].problem, 'not_delivered');
  f.db.prepare('UPDATE users SET banned=0 WHERE id=?').run(PLAYER);
  const other = f.pay(OWNER, row, 2500);
  f.funding.settle({ userId: PLAYER, id: row.id, payment: other });
  await f.pickUp();
  assert.deepEqual(f.reviews(OWNER).map((r) => [r.paymentId, r.problem]), [[waiting.id, 'second_payment']]);
  assert.equal(f.playerChips(), 20_000);
});

test('a payment waiting for delivery is still cleared up when nothing was checked for days', async () => {
  const f = fixture();
  const row = f.offer();
  const waiting = f.pay(OWNER, row, 2500);
  f.db.prepare('UPDATE users SET banned=1 WHERE id=?').run(PLAYER);
  await f.pickUp();
  f.db.prepare('UPDATE users SET banned=0 WHERE id=?').run(PLAYER);
  f.funding.settle({ userId: PLAYER, id: row.id, payment: f.pay(OWNER, row, 2500) });
  f.wait(3 * 24 * 60 * 60 * 1000);
  await f.pickUp();
  assert.deepEqual(f.reviews(OWNER).map((r) => [r.paymentId, r.problem]), [[waiting.id, 'second_payment']]);
  // Once cleared up, the paid request is old enough to leave the search.
  f.asked.length = 0;
  await f.pickUp();
  assert.deepEqual(f.asked, []);
});

test('the organizer cannot close a payment that is still being delivered, or hide a refusal from the player', async () => {
  const f = fixture();
  const row = f.offer();
  const payment = f.pay(OWNER, row, 2600);
  f.db.prepare('UPDATE users SET banned=1 WHERE id=?').run(PLAYER);
  await f.pickUp();
  const close = (body) => f.funding.closePaymentReview({ organizerId: OWNER, paymentId: payment.id, ...body });
  assert.throws(() => close({ resolution: 'dismissed' }), { status: 409 });
  f.db.prepare('UPDATE users SET banned=0 WHERE id=?').run(PLAYER);
  await f.pickUp();
  assert.throws(() => close({ resolution: 'refunded', reference: payment.transactionId.toUpperCase() }), { status: 400 });
  close({ resolution: 'dismissed' });
  assert.deepEqual(f.reviews(OWNER), []);
  assert.equal(f.reviews(PLAYER)[0].resolution, 'dismissed');
  f.wait(31 * 24 * 60 * 60 * 1000);
  assert.deepEqual(f.reviews(PLAYER), []);
});

test('a payment waiting for delivery is still delivered after the merchant list has moved on', async () => {
  const f = fixture();
  const row = f.offer();
  f.pay(OWNER, row, 2500);
  f.db.prepare('UPDATE users SET banned=1 WHERE id=?').run(PLAYER);
  await f.pickUp();
  for (let i = 0; i < RECENT; i++) f.pay(OWNER, row, 2500, { customerReference: `someone-else-${i}` });
  f.db.prepare('UPDATE users SET banned=0 WHERE id=?').run(PLAYER);
  assert.equal(await f.pickUp(), 1);
  assert.equal(f.playerChips(), 20_000);
  assert.deepEqual(f.reviews(OWNER), []);
});

test('a session settlement is picked up too', async () => {
  const f = fixture();
  const request = f.funding.create({ userId: PLAYER, organizerId: OWNER, amount: 1000, key: 'session' });
  const session = f.sessionCredit.propose({ userId: OWNER, fundingRequestId: request.id, feeCents: 1000 });
  f.sessionCredit.accept({ userId: PLAYER, id: session.id });
  f.db.prepare('UPDATE organizer_chip_accounts SET balance=400 WHERE organizer_id=? AND account_key=?').run(OWNER, `wallet:${PLAYER}`);
  f.sessionCredit.finish({ userId: PLAYER, id: session.id });
  const due = f.sessionCredit.attachLink({ userId: OWNER, id: session.id, paymentLinkId: randomUUID() });
  assert.equal(due.dueCents, 600);
  f.pay(OWNER, due, 600);
  assert.equal(await f.pickUp(), 1);
  assert.equal(f.sessionCredit.get(PLAYER, session.id).state, 'paid');
});

test('only the organizer can close a payment review, and a refund needs its transaction', async () => {
  const f = fixture();
  const payment = f.pay(OWNER, f.offer(), 2600);
  await f.pickUp();
  let reply;
  const route = createOrganizerFundingRoutes({ db: f.db, funding: f.funding, providers: {}, mode: 'enforce', requireUser: (req) => ({ id: req.actor }),
    readBody: async (req) => req.body, json: (_res, status, body) => { reply = { status, body }; } });
  const close = (actor, body) => route({ actor, method: 'POST', body }, {}, new URL(`http://test/api/marketplace/chips/funding/reviews/${payment.id}`));
  await assert.rejects(close(PLAYER, { resolution: 'dismissed' }), { status: 404 });
  await assert.rejects(close(OWNER, { resolution: 'refunded' }), { status: 400 });
  await assert.rejects(close(OWNER, { resolution: 'refunded', reference: payment.transactionId }), { status: 400 });
  await close(OWNER, { resolution: 'refunded', reference: '0xrefund-transaction' });
  assert.equal(reply.status, 200);
  assert.deepEqual(f.reviews(OWNER), []);
  await assert.rejects(close(OWNER, { resolution: 'dismissed' }), { status: 409 });
  await route({ actor: OWNER, method: 'GET' }, {}, new URL('http://test/api/marketplace/chips/funding'));
  assert.deepEqual(reply.body.reviews, []);
});
