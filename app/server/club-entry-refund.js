// SPDX-License-Identifier: AGPL-3.0-only
// Records a refund the merchant already sent from their own wallet. NervixPay cannot move money back.
// The payment and earning rows are immutable, so the refund is its own row and totals leave it out.

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

export function ensureClubEntryRefunds(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS club_entry_refunds (
      order_id TEXT PRIMARY KEY, amount_cents INTEGER NOT NULL CHECK(amount_cents>0),
      reference TEXT NOT NULL UNIQUE COLLATE NOCASE, reason TEXT NOT NULL, actor TEXT NOT NULL,
      fee_credit_reversed_cents INTEGER NOT NULL, fee_credit_spent_cents INTEGER NOT NULL,
      coupon_voided_cents INTEGER NOT NULL, membership_removed INTEGER NOT NULL,
      overpaid_cents INTEGER NOT NULL, bonus_chips_kept INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS club_entry_refunds_no_update BEFORE UPDATE ON club_entry_refunds BEGIN SELECT RAISE(ABORT,'immutable club entry refund'); END;
    CREATE TRIGGER IF NOT EXISTS club_entry_refunds_no_delete BEFORE DELETE ON club_entry_refunds BEGIN SELECT RAISE(ABORT,'immutable club entry refund'); END;
  `);
}

function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** What the player paid, and what is still owed back: a coupon they already spent is no longer due. */
export function clubRefundAmounts(order, payment, coupon) {
  if (coupon) return { paidCents: order.fee_cents + coupon.issued_cents, dueCents: order.fee_cents + coupon.remaining_cents };
  // Without a coupon nothing above the fee was given back, so everything received is due.
  const unitsPerCent = { bnb: 10n ** 16n, polygon: 10000n }[payment.network];
  const received = unitsPerCent ? Number(BigInt(payment.amount_base_units) / unitsPerCent) : 0;
  const paidCents = Math.max(order.fee_cents, received);
  return { paidCents, dueCents: paidCents };
}

// A payment and the access it starts share one time. Rows from older versions differ by the few milliseconds
// between two statements, far less than leaving, asking again and being approved can take.
const OLD_ROW_GAP_MS = 50;

/**
 * Whether the current access rests on this payment alone. A membership row keeps the time its access began:
 * the payment made then started it and later ones add to it. Earlier entries were given up, and access that
 * began without a payment was given freely, so a refund never ends it.
 */
function losesAccess(db, order, at) {
  const member = db.prepare("SELECT updated_at began FROM organizer_club_members WHERE organizer_id=? AND user_id=? AND status='approved'").get(order.organizer_id, order.user_id);
  if (!member) return false;
  const subscribed = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='club_member_subscriptions'").get()
    && db.prepare("SELECT 1 FROM club_member_subscriptions WHERE organizer_id=? AND user_id=? AND status='active' AND expires_at>?").get(order.organizer_id, order.user_id, at);
  if (subscribed) return false;
  const began = Date.parse(member.began);
  const payments = db.prepare(`SELECT o.id, COALESCE(res.resolved_at,p.received_at) at, EXISTS(SELECT 1 FROM club_entry_refunds r WHERE r.order_id=o.id) refunded
    FROM club_entry_orders o JOIN club_entry_payments p ON p.order_id=o.id LEFT JOIN club_entry_order_resolutions res ON res.order_id=o.id
    WHERE o.organizer_id=? AND o.user_id=? AND o.status='settled'`).all(order.organizer_id, order.user_id)
    .filter(payment => Date.parse(payment.at) >= began - OLD_ROW_GAP_MS);
  const paidStart = payments.some(payment => Date.parse(payment.at) <= began);
  return paidStart && payments.some(payment => payment.id === order.id) && payments.every(payment => payment.id === order.id || payment.refunded);
}

/**
 * amountCents is what the merchant sent. It may exceed what is due when the player spent a coupon after the
 * money left; the difference is recorded as overpaid.
 */
export function refundClubEntry({ db, clubs, billing, orderId, amountCents, reference, reason, actor, now = Date.now }) {
  return transaction(db, () => {
    const order = db.prepare('SELECT * FROM club_entry_orders WHERE id=?').get(orderId);
    if (!order) fail('Club entry order not found.', 404);
    const existing = db.prepare('SELECT * FROM club_entry_refunds WHERE order_id=?').get(orderId);
    if (existing) {
      if (existing.reference.toLowerCase() === reference.toLowerCase() && existing.amount_cents === amountCents) return { ...existing, replayed: true };
      fail('This club entry payment was already refunded.', 409);
    }
    const payment = db.prepare('SELECT * FROM club_entry_payments WHERE order_id=?').get(orderId);
    if (order.status !== 'settled' || !payment) fail('Only a completed club entry payment can be refunded here.', 409);
    if (payment.network === 'internal') fail('This entry was paid with a coupon, so there is no money to send back.', 409);
    if (db.prepare('SELECT 1 FROM club_entry_payments WHERE transaction_id=? COLLATE NOCASE').get(reference)) fail('That is a player\'s payment. Enter the transaction of the refund you sent.');
    if (db.prepare('SELECT 1 FROM club_entry_refunds WHERE reference=?').get(reference)
      || db.prepare("SELECT 1 FROM club_entry_order_resolutions WHERE resolution='mark_refunded' AND reference=? COLLATE NOCASE").get(reference)
      || db.prepare('SELECT 1 FROM club_payment_reviews WHERE reference=?').get(reference)) fail('That refund transaction is already recorded for another order.', 409);
    const coupon = db.prepare('SELECT * FROM club_coupons WHERE source_order=?').get(orderId);
    const { paidCents, dueCents } = clubRefundAmounts(order, payment, coupon);
    if (!Number.isSafeInteger(amountCents) || amountCents < dueCents) fail('The refund must cover the full amount due.');
    if (amountCents > paidCents) fail('The refund cannot be more than the player paid.');

    if (coupon) db.prepare('UPDATE club_coupons SET remaining_cents=0 WHERE code=?').run(coupon.code);
    const credit = payment.organizer_fee_credit_cents || 0;
    const reversed = credit ? billing.reverseEntryFeeCredit({ organizerId: order.organizer_id, reference: order.reference, amountCents: credit }) : 0;
    const bonusReversed = billing.reverseHouse({ organizerId: order.organizer_id, orderId });
    const ts = new Date(now()).toISOString();
    const removed = losesAccess(db, order, ts) && clubs.leave({ organizerId: order.organizer_id, userId: order.user_id }).status === 'removed';
    db.prepare('INSERT INTO club_entry_refunds VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(orderId, amountCents, reference, reason, actor,
      reversed, credit - reversed, coupon?.remaining_cents || 0, removed ? 1 : 0, amountCents - dueCents, payment.organizer_bonus_chips || 0, ts);
    db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
      .run(actor, 'admin_club_order_refunded', JSON.stringify({ orderId, amountCents, reference, reason, feeCreditReversedCents: reversed, feeCreditSpentCents: credit - reversed, firstEntryBonusReversedCents: bonusReversed, overpaidCents: amountCents - dueCents, membershipRemoved: removed, bonusChipsKept: payment.organizer_bonus_chips || 0 }));
    return { ...db.prepare('SELECT * FROM club_entry_refunds WHERE order_id=?').get(orderId), replayed: false };
  });
}
