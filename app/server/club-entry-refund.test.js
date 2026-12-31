// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createOrganizerBilling } from './organizer-billing.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createClubEntryLedger } from './club-entry-ledger.js';
import { createClubSubscriptions } from './club-subscriptions.js';
import { createAdminNervixPayRoutes } from './admin-nervixpay.js';

const REFUND = '0xrefund-transaction-1';

function fixture(tick = 1) {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY,login TEXT,nick TEXT,avatar TEXT,country TEXT,is_admin INTEGER DEFAULT 0,banned INTEGER DEFAULT 0,deleted_at TEXT);
    INSERT INTO users(id,login,nick,is_admin) VALUES(1,'admin','Admin',1),(2,'host','Host',0),(3,'player','Player',0),(4,'creator','Creator',0);
    CREATE TABLE audit_log(id INTEGER PRIMARY KEY,actor TEXT,action TEXT,detail TEXT,created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE tables(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER,status TEXT,start_at TEXT,entrants INTEGER);
    CREATE TABLE hands(id INTEGER PRIMARY KEY,table_id TEXT,created_at TEXT);
    CREATE TABLE organizer_chip_journals(id INTEGER PRIMARY KEY,organizer_id INTEGER,kind TEXT,amount INTEGER,created_at TEXT);`);
  let time = Date.parse('2026-12-24T12:00:00Z');
  const now = () => (time += tick);
  const billing = createOrganizerBilling({ db, now, mode: 'enforce' }), clubs = createOrganizerClubs({ db, now });
  db.exec(`INSERT INTO organizer_billing_memberships VALUES(2,'organizer',1,'2099-01-01');
    INSERT INTO organizer_club_profiles(owner_id,name,description,entry_fee_cents,created_at,updated_at) VALUES(2,'Club','',500,'','')`);
  const ledger = createClubEntryLedger({ db, clubs, grantHouse: billing.grantHouse, grantCredit: billing.redeemCredit, grantBonus: billing.grantEntryFeeCredit, publisherUserId: 4, merchantId: 'merchant', now });
  let reply;
  const handler = createAdminNervixPayRoutes({ db, getSetting: (_k, fallback) => fallback, setSetting() {}, organizerClubs: clubs, billing, env: {}, now,
    json: (_res, status, data) => { reply = { status, data }; }, requireAdmin: () => ({ id: 1, login: 'admin' }), readBody: async req => req.body });
  let n = 0;
  const f = { db, now, billing, clubs, ledger, wait: (ms = 3600000) => { time += ms; },
    pay({ excessCents = 0, fee = 500, player = 3 } = {}) {
      f.wait();
      const id = ++n, free = excessCents > 0;
      if (free) db.exec('UPDATE organizer_club_profiles SET entry_fee_cents=0');
      const cents = free ? 100 : fee;
      const order = ledger.create({ organizerId: 2, userId: player, quotedFeeCents: cents, checkoutCents: cents + excessCents, paymentLinkId: `link-${id}`, idempotencyKey: `key-${id}`,
        ...(free ? { freeClubMembership: true, expectedNetwork: 'polygon', expectedToken: 'USDC' } : {}) });
      ledger.settle({ orderId: order.id, providerOrderId: `pay-${id}`, transactionId: `0xpayment-${id}`, network: 'bnb', token: 'USDT', amountBaseUnits: String(BigInt(cents + excessCents) * 10n ** 16n), paidAt: order.createdAt, excessCents });
      return order;
    },
    call: async (method, path, body) => { f.wait(); reply = null; await handler({ method, body }, {}, new URL('http://local' + path)); return reply; },
    refund: (order, body = {}) => f.call('POST', `/api/admin/nervixpay/club-orders/${order.id}/refund`, { sent: true, amountCents: 500, reference: REFUND, reason: 'Player asked', ...body }),
    listed: async order => (await f.call('GET', '/api/admin/nervixpay/overview')).data.clubEntryOrders.find(o => o.id === order.id),
    feeCredit: () => billing.account(2).fee_credit_cents,
  };
  return f;
}

test('a refund ends access, takes back the shares and keeps the payment history', async () => {
  const f = fixture(), order = f.pay();
  assert.equal(f.clubs.canEnter(2, 3), true); assert.ok(f.feeCredit() > 0); assert.ok(f.ledger.earnings(4).netCents > 0);
  const before = await f.listed(order);
  assert.equal(before.refundable, true); assert.equal(before.refund_due_cents, 500);
  const done = await f.refund(order);
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(f.clubs.canEnter(2, 3), false); assert.equal(f.feeCredit(), 0);
  assert.equal(order.refunded, false); assert.equal(f.ledger.get(order.id, 3).refunded, true);
  const earnings = f.ledger.earnings(4);
  assert.equal(earnings.netCents, 0); assert.equal(earnings.orders, 0); assert.equal(earnings.entries[0].refunded, true);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM club_entry_payments').get().n, 1);
  const after = await f.listed(order);
  assert.equal(after.effective_status, 'refunded'); assert.equal(after.refundable, false); assert.equal(after.refund_ref, REFUND);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='admin_club_order_refunded'").get().n, 1);
});

test('the same refund sent twice counts once and a second refund is refused', async () => {
  const f = fixture(), order = f.pay(); await f.refund(order);
  const again = await f.refund(order); assert.equal(again.status, 200); assert.equal(again.data.refund.replayed, true);
  assert.equal(f.feeCredit(), 0);
  assert.equal((await f.refund(order, { reference: '0xanother' })).status, 409);
  const second = f.pay(); assert.equal(f.clubs.canEnter(2, 3), true, 'the player can pay and join again');
  assert.equal((await f.refund(second)).status, 409, 'one transaction cannot refund two orders');
  assert.equal(f.clubs.canEnter(2, 3), true);
});

test('nothing changes unless the money was sent, the amount fits and the transaction is a new one', async () => {
  const f = fixture(), order = f.pay();
  for (const body of [{ sent: undefined }, { amountCents: 501 }, { amountCents: 499 }, { amountCents: 0 }, { amountCents: '500' }, { reference: '0xPAYMENT-1' }, { reference: '' }, { reason: '' }])
    assert.equal((await f.refund(order, body)).status, 400, JSON.stringify(body));
  assert.equal((await f.refund({ id: 'missing' })).status, 404);
  assert.equal(f.clubs.canEnter(2, 3), true); assert.equal(f.db.prepare('SELECT COUNT(*) n FROM club_entry_refunds').get().n, 0);
});

test('fee credit the organizer already used stays used and is reported', async () => {
  const f = fixture(), order = f.pay(), credit = f.feeCredit();
  f.db.prepare("INSERT INTO organizer_fee_credit_movements VALUES('spent',2,?)").run(-(credit - 10));
  const { refund } = (await f.refund(order)).data;
  assert.equal(refund.fee_credit_reversed_cents, 10); assert.equal(refund.fee_credit_spent_cents, credit - 10); assert.equal(f.feeCredit(), 0);
});

// `before` is how many tournaments were cancelled before the entry was refunded; the rest are cancelled after it.
for (const { fee, credit, events } of [{ fee: 500, credit: 320, events: 1 }, { fee: 1000, credit: 640, events: 1 }, { fee: 10000, credit: 6400, events: 3 }])
  for (let before = 0; before <= events; before++) test(`a refunded $${fee / 100} entry leaves no credit behind: ${before} of ${events} cancelled before the refund, the rest after`, async () => {
    const f = fixture();
    f.billing.credit({ userId: 2, amountCents: 3000, reference: 'own-money', actor: 1 });
    f.db.prepare('UPDATE organizer_club_profiles SET entry_fee_cents=?').run(fee);
    const held = () => { const a = f.billing.account(2); return [a.balance_cents, a.fee_credit_cents]; };
    const order = f.pay({ fee });
    assert.deepEqual(held(), [3100, credit], 'the first entry adds a $1 bonus and its fee credit');
    const ids = Array.from({ length: events }, (_, i) => `evt-${i}`);
    for (const id of ids) f.billing.setup({ userId: 2, kind: 'tournament', resourceId: id, idempotencyKey: id, create: () => ({ id }) });
    const cancel = id => f.billing.refundTournamentSetup({ userId: 2, tournamentId: id });
    const refund = async () => { const { status, data } = await f.refund(order, { amountCents: fee }); assert.equal(status, 200, JSON.stringify(data)); };
    for (const id of ids.slice(0, before)) { cancel(id); assert.equal(cancel(id), 0); }
    await refund(); await refund();
    for (const id of ids.slice(before)) { cancel(id); assert.equal(cancel(id), 0); }
    assert.deepEqual(held(), [3000, 0], "only the organizer's own money is left");
    await refund();
    for (const id of ids) assert.equal(cancel(id), 0);
    assert.deepEqual(held(), [3000, 0], 'repeating every step changes nothing');
  });

// A club with its own money, any number of entries (each from a new player), tournaments and table hours.
// Refunds and cancellations are sent twice: the second one must change nothing.
function club(own) {
  const f = fixture(), entries = [], live = new Map(); let n = 0, hours = 0;
  f.billing.credit({ userId: 2, amountCents: own, reference: 'own-money', actor: 1 });
  const c = {
    entries, live,
    held: () => { const a = f.billing.account(2); return { money: a.balance_cents, fees: a.fee_credit_cents }; },
    enter(fee = 500) {
      const player = 100 + entries.length;
      f.db.prepare('INSERT INTO users(id,login,nick) VALUES(?,?,?)').run(player, `p${player}`, `P${player}`);
      f.db.prepare('UPDATE organizer_club_profiles SET entry_fee_cents=?').run(fee);
      const before = c.held(), order = f.pay({ fee, player }), after = c.held();
      return entries.push({ order, fee, bonus: after.money - before.money, credit: after.fees - before.fees, refunded: false }) - 1;
    },
    create() { const id = `evt-${++n}`; f.billing.setup({ userId: 2, kind: 'tournament', resourceId: id, idempotencyKey: id, create: () => ({ id }) }); live.set(id, 500); return id; },
    playHour() { f.billing.startCash({ userId: 2, tableId: `table-${++n}`, idempotencyKey: `hour-${n}` }); hours += 500; },
    async refund(i) {
      const entry = entries[i], body = { amountCents: entry.fee, reference: `0xrefund-of-${i}` };
      assert.equal((await f.refund(entry.order, body)).status, 200); entry.refunded = true;
      const held = c.held(); assert.equal((await f.refund(entry.order, body)).data.refund.replayed, true); assert.deepEqual(c.held(), held);
    },
    cancel(id) {
      f.billing.refundTournamentSetup({ userId: 2, tournamentId: id }); live.delete(id);
      const held = c.held(); assert.equal(f.billing.refundTournamentSetup({ userId: 2, tournamentId: id }), 0); assert.deepEqual(c.held(), held);
    },
    kept: () => entries.filter(e => !e.refunded).reduce((sum, e) => ({ money: sum.money + e.bonus, fees: sum.fees + e.credit }), { money: own, fees: 0 }),
    // What is theirs whatever happens: own money and the credits of entries that stand, less the fees not returned.
    check() { const { money, fees } = c.held(), kept = c.kept(); assert.ok(money + fees >= kept.money + kept.fees - hours - 500 * live.size, 'the organizer never loses credits of their own'); },
  };
  return c;
}
const orders = list => list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.toSpliced(i, 1)).map(rest => [x, ...rest]));

test('two refunded entries behind one cancelled tournament leave only own money, in every order', async () => {
  for (const order of orders(['a', 'b', 'cancel'])) {
    const c = club(3000); c.enter(); c.enter(); const id = c.create();
    for (const step of order) { step === 'cancel' ? c.cancel(id) : await c.refund(step === 'a' ? 0 : 1); c.check(); }
    assert.deepEqual(c.held(), { money: 3000, fees: 0 }, order.join(', '));
  }
});

test('five refunded entries behind three cancelled tournaments leave only own money, in the order paid and the reverse', async () => {
  for (const list of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0]]) for (const first of ['refunds', 'cancellations']) {
    const c = club(3000); for (let i = 0; i < 5; i++) c.enter(); const ids = [c.create(), c.create(), c.create()];
    if (first === 'cancellations') ids.forEach(c.cancel);
    for (const i of list) await c.refund(i);
    if (first === 'refunds') ids.forEach(c.cancel);
    assert.deepEqual(c.held(), { money: 3000, fees: 0 });
  }
});

test('two refunded $100 entries behind twenty cancelled tournaments leave only own money, whichever is refunded first', async () => {
  for (const list of [[0, 1], [1, 0]]) for (const first of ['refunds', 'cancellations']) {
    const c = club(3000); c.enter(10000); c.enter(10000); const ids = Array.from({ length: 20 }, c.create);
    if (first === 'cancellations') ids.forEach(c.cancel);
    for (const i of list) { await c.refund(i); c.check(); }
    if (first === 'refunds') ids.forEach(c.cancel);
    assert.deepEqual(c.held(), { money: 3000, fees: 0 });
  }
});

test('an entry that was not refunded keeps its credit, though it paid part of the fee', async () => {
  for (const refunded of [0, 1]) for (const cancelFirst of [false, true]) {
    const c = club(3000); c.enter(); c.enter(); const id = c.create();
    if (cancelFirst) c.cancel(id);
    await c.refund(refunded); c.check();
    if (!cancelFirst) c.cancel(id);
    assert.deepEqual(c.held(), { money: 3100, fees: 320 });
  }
});

test('credit used on a table stays used and is not taken from another entry', async () => {
  const c = club(3000); c.enter(); c.playHour(); c.enter(); const id = c.create(), { money } = c.held();
  await c.refund(0); assert.equal(c.held().money, money); c.cancel(id); c.check();
  assert.equal(c.held().fees, 320, "the second entry's credit came back in full");
});

test('random entries, tournaments, refunds and cancellations always settle to what the organizer is due', async () => {
  let seed = 627; const random = n => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 150; round++) {
    const c = club(20000), steps = [];
    for (let i = 0; i < 24; i++) {
      const open = c.entries.flatMap((e, k) => e.refunded ? [] : [k]), pick = random(5), ids = [...c.live.keys()]; steps.push(pick);
      if (pick === 0) c.enter([500, 1000, 2500][random(3)]);
      else if (pick <= 2 && c.live.size < 8) c.create();
      else if (pick === 3 && open.length) await c.refund(open[random(open.length)]);
      else if (pick === 4 && ids.length) c.cancel(ids[random(ids.length)]);
      c.check();
    }
    if (round % 2) for (const [i, e] of c.entries.entries()) if (!e.refunded) await c.refund(i);
    while (c.live.size) c.cancel([...c.live.keys()][random(c.live.size)]);
    assert.deepEqual(c.held(), c.kept(), `round ${round}: ${steps}`);
    if (round % 2) assert.deepEqual(c.held(), { money: 20000, fees: 0 });
  }
});

test('with table hours in between, the order of refunds and cancellations does not matter', async () => {
  let seed = 41; const random = n => (seed = (seed * 48271) % 2147483647) % n;
  const shuffle = list => list.map(x => [random(1e6), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  for (let round = 0; round < 25; round++) {
    const plan = Array.from({ length: 10 }, () => random(3)), refunds = [0, 1, 2, 3].filter(() => random(3)); let expected;
    for (let order = 0; order < 4; order++) {
      const c = club(20000); for (const step of plan) step === 0 ? c.enter() : step === 1 ? c.create() : c.playHour();
      for (const step of shuffle([...refunds.filter(i => i < c.entries.length), ...c.live.keys()])) { typeof step === 'number' ? await c.refund(step) : c.cancel(step); c.check(); }
      expected ??= c.held(); assert.deepEqual(c.held(), expected, `round ${round}`);
    }
  }
});

test('an unused coupon is refunded and voided, a used part is not due', async () => {
  const f = fixture(), order = f.pay({ excessCents: 200 });
  assert.equal((await f.listed(order)).refund_due_cents, 300);
  f.db.prepare('UPDATE club_coupons SET remaining_cents=50').run();
  assert.equal((await f.listed(order)).refund_due_cents, 150);
  assert.equal((await f.refund(order, { amountCents: 150 })).status, 200);
  assert.equal(f.ledger.coupons(3)[0].remainingCents, 0);
});

test('an overpayment that never became a coupon is refunded in full', async () => {
  const f = fixture(), order = f.ledger.create({ organizerId: 2, userId: 3, quotedFeeCents: 500, paymentLinkId: 'link', idempotencyKey: 'over' });
  f.ledger.settle({ orderId: order.id, providerOrderId: 'over', transactionId: '0xover', network: 'bnb', token: 'USDT', amountBaseUnits: '8000100000000000000', paidAt: order.createdAt });
  assert.equal((await f.listed(order)).refund_due_cents, 800);
  assert.equal((await f.refund(order, { amountCents: 500 })).status, 400);
  assert.equal((await f.refund(order, { amountCents: 800 })).status, 200);
});

test('a coupon spent after the money left is reported as overpaid', async () => {
  const f = fixture(), order = f.pay({ excessCents: 200 });
  f.db.prepare('UPDATE club_coupons SET remaining_cents=0').run();
  const { refund } = (await f.refund(order, { amountCents: 300 })).data;
  assert.equal(refund.overpaid_cents, 200); assert.equal(refund.coupon_voided_cents, 0);
  assert.equal((await f.listed(order)).refund_overpaid_cents, 200);
});

test('an entry given up earlier does not keep access after a refund', async () => {
  const f = fixture(); f.pay(); f.clubs.leave({ organizerId: 2, userId: 3 });
  const { refund } = (await f.refund(f.pay())).data;
  assert.equal(refund.membership_removed, 1); assert.equal(f.clubs.canEnter(2, 3), false);
});

test('refunding an old entry keeps the access of a later one', async () => {
  const f = fixture(), old = f.pay(); f.clubs.leave({ organizerId: 2, userId: 3 }); f.pay();
  assert.equal((await f.refund(old)).data.refund.membership_removed, 0); assert.equal(f.clubs.canEnter(2, 3), true);
});

test('a duplicate payment approved from review can be refunded in full without losing the original access', async () => {
  const f = fixture(), open = [1, 2].map(i => f.ledger.create({ organizerId: 2, userId: 3, quotedFeeCents: 500, paymentLinkId: `d${i}`, idempotencyKey: `d${i}` }));
  open.forEach((order, i) => f.ledger.settle({ orderId: order.id, providerOrderId: `d${i}`, transactionId: `0xdup${i}`, network: 'bnb', token: 'USDT', amountBaseUnits: String((i ? 700n : 500n) * 10n ** 16n), paidAt: order.createdAt }));
  assert.equal((await f.call('POST', `/api/admin/nervixpay/club-orders/${open[1].id}/resolve-review`, { resolution: 'approve_membership', reference: 'kept', reason: 'Player asked' })).status, 200);
  assert.equal((await f.listed(open[1])).refund_due_cents, 700);
  assert.equal((await f.refund(open[1], { amountCents: 700 })).status, 200);
  assert.equal(f.clubs.canEnter(2, 3), true); assert.equal((await f.listed(open[1])).effective_status, 'refunded');
  assert.equal((await f.refund(open[0], { reference: '0xsecond' })).status, 200); assert.equal(f.clubs.canEnter(2, 3), false);
});

test('refunding an approved late payment ends the access it gave after the player had left', async () => {
  const f = fixture(), late = f.ledger.create({ organizerId: 2, userId: 3, quotedFeeCents: 500, paymentLinkId: 'late', idempotencyKey: 'late' });
  f.pay(); // makes the player a member, so the other checkout can only land in review
  f.ledger.settle({ orderId: late.id, providerOrderId: 'late', transactionId: '0xlate', network: 'bnb', token: 'USDT', amountBaseUnits: '5000000000000000000', paidAt: late.createdAt });
  f.clubs.leave({ organizerId: 2, userId: 3 });
  assert.equal((await f.call('POST', `/api/admin/nervixpay/club-orders/${late.id}/resolve-review`, { resolution: 'approve_membership', reference: 'let in', reason: 'Player asked' })).status, 200);
  assert.equal(f.clubs.canEnter(2, 3), true);
  assert.equal((await f.refund(late)).data.refund.membership_removed, 1); assert.equal(f.clubs.canEnter(2, 3), false);
});

test('access rests on the payments behind the current membership, in the order they were granted', async () => {
  const leave = f => f.clubs.leave({ organizerId: 2, userId: 3 }), approve = (f, order) => f.call('POST', `/api/admin/nervixpay/club-orders/${order.id}/resolve-review`, { resolution: 'approve_membership', reference: 'let in', reason: 'Player asked' });
  const inReview = f => { const order = f.ledger.create({ organizerId: 2, userId: 3, quotedFeeCents: 500, paymentLinkId: 'late', idempotencyKey: 'late' }); return { order, arrive: () => f.ledger.settle({ orderId: order.id, providerOrderId: 'late', transactionId: '0xlate', network: 'bnb', token: 'USDT', amountBaseUnits: '5000000000000000000', paidAt: '2020-01-01T00:00:00Z' }) }; };
  // Received first, approved last: it alone gave the current access.
  const f = fixture(), late = inReview(f); late.arrive(); const paid = f.pay(); leave(f); await approve(f, late.order);
  assert.equal((await f.refund(paid)).data.refund.membership_removed, 0); assert.equal(f.clubs.canEnter(2, 3), true);
  assert.equal((await f.refund(late.order, { reference: '0xlast' })).data.refund.membership_removed, 1);
  // An entry given up before the current one never backs it, even behind an approved duplicate.
  const g = fixture(), dup = inReview(g); g.pay(); leave(g); const current = g.pay(); dup.arrive(); await approve(g, dup.order);
  assert.equal((await g.refund(current)).data.refund.membership_removed, 0);
  assert.equal((await g.refund(dup.order, { reference: '0xlast' })).data.refund.membership_removed, 1); assert.equal(g.clubs.canEnter(2, 3), false);
});

test('access given without a payment is never taken away by a refund', async () => {
  const f = fixture(), paid = f.pay(); f.clubs.leave({ organizerId: 2, userId: 3 });
  f.db.exec('UPDATE organizer_club_profiles SET entry_fee_cents=0'); f.wait(); f.clubs.requestJoin({ organizerId: 2, userId: 3, message: 'Hello' });
  f.wait(); f.clubs.respond({ organizerId: 2, actorId: 2, userId: 3, decision: 'approve' });
  assert.equal((await f.refund(paid)).data.refund.membership_removed, 0); assert.equal(f.clubs.canEnter(2, 3), true);
});

test('a free approval seconds after a paid entry was given up is not mistaken for it', async () => {
  const f = fixture(), paid = f.pay(); f.wait(1000); f.clubs.leave({ organizerId: 2, userId: 3 });
  f.db.exec('UPDATE organizer_club_profiles SET entry_fee_cents=0'); f.clubs.requestJoin({ organizerId: 2, userId: 3, message: 'Hello' });
  f.clubs.respond({ organizerId: 2, actorId: 2, userId: 3, decision: 'approve' });
  assert.equal((await f.refund(paid)).data.refund.membership_removed, 0); assert.equal(f.clubs.canEnter(2, 3), true);
});

test('a payment and the access it started share one moment, however slow the server is', async () => {
  const f = fixture(1000), paid = f.pay();
  assert.equal(f.db.prepare('SELECT updated_at at FROM organizer_club_members WHERE user_id=3').get().at, f.db.prepare('SELECT received_at at FROM club_entry_payments').get().at);
  assert.equal((await f.refund(paid)).data.refund.membership_removed, 1);
});

test('a running club subscription keeps access when an entry payment is refunded', async () => {
  for (const [days, removed] of [[0, 0], [31, 1]]) {
    const f = fixture(), paid = f.pay(), subscriptions = createClubSubscriptions({ db: f.db, clubs: f.clubs, now: f.now });
    const tier = subscriptions.upsertTier({ organizerId: 2, actorId: 2, slug: 'monthly', name: 'Monthly pass', period: 'monthly', priceCents: 500 });
    subscriptions.activateSubscription({ tierId: tier.id, userId: 3, paymentReference: 'sub-1' });
    f.wait(days * 86400000);
    assert.equal((await f.refund(paid)).data.refund.membership_removed, removed);
  }
});

test('one refund transaction cannot also close a payment in review', async () => {
  const f = fixture(), open = [1, 2, 3].map(i => f.ledger.create({ organizerId: 2, userId: 3, quotedFeeCents: 500, paymentLinkId: `r${i}`, idempotencyKey: `r${i}` }));
  open.forEach((order, i) => f.ledger.settle({ orderId: order.id, providerOrderId: `r${i}`, transactionId: `0xrev${i}`, network: 'bnb', token: 'USDT', amountBaseUnits: '5000000000000000000', paidAt: order.createdAt }));
  const resolve = (order, reference) => f.call('POST', `/api/admin/nervixpay/club-orders/${order.id}/resolve-review`, { resolution: 'mark_refunded', reference, reason: 'Late payment' });
  assert.equal((await resolve(open[1], '0xused')).status, 200);
  assert.equal((await f.refund(open[0], { reference: '0xUSED' })).status, 409);
  assert.equal((await f.refund(open[0], { reference: '0xrev2' })).status, 400, 'another player payment is not a refund');
  assert.equal((await f.refund(open[0])).status, 200); assert.equal((await resolve(open[2], REFUND)).status, 409);
});

test('a failure part way leaves everything as it was', async () => {
  const f = fixture(), order = f.pay({ excessCents: 200 }), credit = f.feeCredit(); f.db.exec('DROP TABLE audit_log');
  await assert.rejects(f.refund(order, { amountCents: 300 }));
  assert.equal(f.feeCredit(), credit); assert.equal(f.clubs.canEnter(2, 3), true); assert.equal(f.ledger.coupons(3)[0].remainingCents, 200);
});

test('an older order can be found by player, order or transaction', async () => {
  const f = fixture(), order = f.pay(); const find = async q => (await f.call('GET', `/api/admin/nervixpay/overview?club_search=${q}`)).data.clubEntryOrders.length;
  for (const q of ['PLAY', order.id, '0xpayment-1']) assert.equal(await find(q), 1);
  assert.equal(await find('nobody'), 0);
});

test('an entry paid by coupon, an unpaid order and a payment in review have no refund here', async () => {
  const f = fixture(), order = f.ledger.create({ organizerId: 2, userId: 3, quotedFeeCents: 500, paymentLinkId: 'link', idempotencyKey: 'open' });
  assert.equal((await f.refund(order)).status, 409);
  f.ledger.settle({ orderId: order.id, providerOrderId: 'internal', transactionId: 'internal', network: 'internal', token: 'COUPON_USD_CENTS', amountBaseUnits: '500', paidAt: order.createdAt });
  assert.equal((await f.refund(order)).status, 409); assert.equal((await f.listed(order)).refundable, false);
});

test('a refund works after the organizer membership ended', async () => {
  const f = fixture(), order = f.pay(); f.db.exec("UPDATE organizer_billing_memberships SET expires_at='2020-01-01'");
  assert.equal((await f.refund(order)).status, 200);
  assert.equal(f.db.prepare('SELECT status FROM organizer_club_members WHERE user_id=3').get().status, 'removed');
});
