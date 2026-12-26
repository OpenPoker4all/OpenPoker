// SPDX-License-Identifier: AGPL-3.0-only
// Money that arrived for a club entry order but could not be applied to it: a second payment of the same
// checkout, or an amount or coin the checkout did not ask for. Each one is kept until an administrator
// records what happened to it, so a player's money is never left unnoticed.
import { verifyClubEntryPayment } from './club-entry-provider.js';
import { ensureClubEntryRefunds } from './club-entry-refund.js';
import { findPayments } from './nervixpay-payment-search.js';

const PAYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UNITS_PER_CENT = { 'bnb:USDC': 10n ** 16n, 'bnb:USDT': 10n ** 16n, 'polygon:USDC': 10000n };
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const text = (value, max) => typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : null;

export function ensureClubPaymentReviews(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS club_payment_reviews (
    provider_order_id TEXT PRIMARY KEY, order_id TEXT NOT NULL, transaction_id TEXT NOT NULL,
    network TEXT NOT NULL, token TEXT NOT NULL, amount_base_units TEXT NOT NULL, paid_at TEXT NOT NULL,
    problem TEXT NOT NULL CHECK(problem IN ('second_payment','wrong_payment')), found_at TEXT NOT NULL,
    resolution TEXT CHECK(resolution IN ('refunded','dismissed')), reference TEXT UNIQUE COLLATE NOCASE,
    reason TEXT, actor TEXT, resolved_at TEXT
  );
  CREATE INDEX IF NOT EXISTS club_payment_reviews_open ON club_payment_reviews(order_id) WHERE resolved_at IS NULL;`);
}

/** Whole cents received, or null for a coin whose value is not known here. */
export function receivedCents({ network, token, amount_base_units: amount }) {
  const unit = UNITS_PER_CENT[`${network}:${token}`];
  return unit ? Number(BigInt(amount) / unit) : null;
}

export const openClubPaymentReviews = (db) => db.prepare('SELECT * FROM club_payment_reviews WHERE resolved_at IS NULL ORDER BY found_at').all();
export const hasOpenClubPaymentReview = (db, orderId) => !!db.prepare('SELECT 1 FROM club_payment_reviews WHERE order_id=? AND resolved_at IS NULL').get(orderId);

/**
 * Apply the merchant's recent payments to this installation's club orders and return how many settled.
 * A payment that cannot be applied is kept for review once, however often it is read again.
 */
export async function reconcileClubPayments({ db, ledger, provider, now = Date.now }) {
  const orders = ledger.reconciliationOrders();
  if (!orders.length || !await provider.ready()) return 0;
  ensureClubPaymentReviews(db);
  const byReference = new Map(orders.map(row => [row.reference, row]));
  const recorded = db.prepare('SELECT 1 FROM club_entry_payments WHERE provider_order_id=? OR (network=? AND transaction_id=?)');
  const keep = db.prepare('INSERT OR IGNORE INTO club_payment_reviews(provider_order_id,order_id,transaction_id,network,token,amount_base_units,paid_at,problem,found_at) VALUES(?,?,?,?,?,?,?,?,?)');
  let settled = 0;
  // The oldest payment opens the club; a later one for the same checkout is the extra one.
  const payments = (await findPayments(provider, [...byReference.keys()], now)).filter(payment => payment?.status === 'paid' && payment.test === false && byReference.has(payment.customerReference))
    .sort((a, b) => Date.parse(a.paidAt) - Date.parse(b.paidAt));
  for (const payment of payments) {
    const row = byReference.get(payment.customerReference);
    try {
      const network = text(payment.network, 80)?.toLowerCase(), transactionId = text(payment.transactionId, 200);
      if (!PAYMENT_ID.test(payment.id) || !network || !transactionId || recorded.get(payment.id, network, transactionId)) continue;
      const order = ledger.get(row.id, row.user_id);
      let problem = 'second_payment';
      if (['pending', 'expired'].includes(order.status)) {
        let receipt = null;
        try { receipt = verifyClubEntryPayment(order, payment, { clubCoupons: true }); }
        catch (error) { if (error.code !== 'club_entry_payment_unverified') throw error; }
        if (receipt) {
          const result = ledger.settle(receipt);
          if (result.applied && result.order.status === 'settled') settled++;
          continue;
        }
        problem = 'wrong_payment';
      }
      const token = text(payment.currencyToken, 80), amount = payment.amountReceivedBaseUnits;
      if (!token || typeof amount !== 'string' || !/^[1-9][0-9]{0,35}$/.test(amount) || !Number.isFinite(Date.parse(payment.paidAt))) { console.warn('Club payment requires review'); continue; }
      if (keep.run(payment.id, row.id, transactionId, network, token, amount, payment.paidAt, problem, new Date(now()).toISOString()).changes) console.warn('Club payment requires review');
    } catch { console.warn('Club payment could not be checked'); }
  }
  return settled;
}

/** Close a review: the money was sent back from the merchant's own wallet, or it needs no refund. */
export function resolveClubPaymentReview({ db, paymentId, resolution, reference = null, reason, actor, now = Date.now }) {
  if (!['refunded', 'dismissed'].includes(resolution)) fail('Choose refunded or dismissed.');
  ensureClubEntryRefunds(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    const review = db.prepare('SELECT * FROM club_payment_reviews WHERE provider_order_id=?').get(paymentId);
    if (!review) fail('Payment not found.', 404);
    if (review.resolved_at) fail('This payment was already reviewed.', 409);
    if (resolution === 'refunded') {
      if (!reference) fail('Enter the transaction of the refund you sent.');
      if (db.prepare('SELECT 1 FROM club_entry_payments WHERE transaction_id=? COLLATE NOCASE').get(reference)
        || db.prepare('SELECT 1 FROM club_payment_reviews WHERE transaction_id=? COLLATE NOCASE').get(reference)) fail('That is a player\'s payment. Enter the transaction of the refund you sent.');
      if (refundReferenceUsed(db, reference)) fail('That refund transaction is already recorded for another order.', 409);
    }
    db.prepare('UPDATE club_payment_reviews SET resolution=?,reference=?,reason=?,actor=?,resolved_at=? WHERE provider_order_id=?')
      .run(resolution, resolution === 'refunded' ? reference : null, reason, actor, new Date(now()).toISOString(), paymentId);
    db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
      .run(actor, 'admin_club_payment_reviewed', JSON.stringify({ paymentId, orderId: review.order_id, resolution, reference, reason }));
    db.exec('COMMIT');
    return db.prepare('SELECT * FROM club_payment_reviews WHERE provider_order_id=?').get(paymentId);
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

const refundReferenceUsed = (db, reference) => !!(db.prepare('SELECT 1 FROM club_entry_refunds WHERE reference=?').get(reference)
  || db.prepare("SELECT 1 FROM club_entry_order_resolutions WHERE resolution='mark_refunded' AND reference=? COLLATE NOCASE").get(reference)
  || db.prepare('SELECT 1 FROM club_payment_reviews WHERE reference=?').get(reference));
