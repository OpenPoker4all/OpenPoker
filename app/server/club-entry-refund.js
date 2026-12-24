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
      || db.prepare("SELECT 1 FROM club_entry_order_resolutions WHERE resolution='mark_refunded' AND reference=? COLLATE NOCASE").get(reference)) fail('That refund transaction is already recorded for another order.', 409);
    const coupon = db.prepare('SELECT * FROM club_coupons WHERE source_order=?').get(orderId);
    const { paidCents, dueCents } = clubRefundAmounts(order, payment, coupon);
    if (!Number.isSafeInteger(amountCents) || amountCents < dueCents) fail('The refund must cover the full amount due.');
    if (amountCents > paidCents) fail('The refund cannot be more than the player paid.');

    if (coupon) db.prepare('UPDATE club_coupons SET remaining_cents=0 WHERE code=?').run(coupon.code);
    const credit = payment.organizer_fee_credit_cents || 0;
    const reversed = credit ? billing.reverseEntryFeeCredit({ organizerId: order.organizer_id, reference: order.reference, amountCents: credit }) : 0;
    // A normal entry can only be paid while not a member, so an earlier one was given up and gives no access now.
    // Only a later payment, or the original behind a duplicate approved while a member, still stands.
    const duplicate = !!db.prepare('SELECT was_member FROM club_entry_order_resolutions WHERE order_id=?').get(orderId)?.was_member;
    const paidAgain = db.prepare(`SELECT 1 FROM club_entry_orders o JOIN club_entry_payments p ON p.order_id=o.id
      WHERE o.organizer_id=? AND o.user_id=? AND o.id<>? AND o.status='settled' AND (p.id>? OR ?=1)
      AND NOT EXISTS (SELECT 1 FROM club_entry_refunds r WHERE r.order_id=o.id)`).get(order.organizer_id, order.user_id, orderId, payment.id, duplicate ? 1 : 0);
    const member = db.prepare("SELECT 1 FROM organizer_club_members WHERE organizer_id=? AND user_id=? AND status='approved'").get(order.organizer_id, order.user_id);
    const removed = !!member && !paidAgain && clubs.leave({ organizerId: order.organizer_id, userId: order.user_id }).status === 'removed';
    db.prepare('INSERT INTO club_entry_refunds VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(orderId, amountCents, reference, reason, actor,
      reversed, credit - reversed, coupon?.remaining_cents || 0, removed ? 1 : 0, amountCents - dueCents, payment.organizer_bonus_chips || 0, new Date(now()).toISOString());
    db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
      .run(actor, 'admin_club_order_refunded', JSON.stringify({ orderId, amountCents, reference, reason, feeCreditReversedCents: reversed, feeCreditSpentCents: credit - reversed, overpaidCents: amountCents - dueCents, membershipRemoved: removed, bonusChipsKept: payment.organizer_bonus_chips || 0 }));
    return { ...db.prepare('SELECT * FROM club_entry_refunds WHERE order_id=?').get(orderId), replayed: false };
  });
}
