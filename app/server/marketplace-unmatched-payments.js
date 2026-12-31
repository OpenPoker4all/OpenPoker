// SPDX-License-Identifier: AGPL-3.0-only
// Marketplace payments that arrived for one of our orders but could not be applied to it: a wrong
// amount or coin, a second payment, or one first seen long after its order ended. The money is in the creator's wallet, so the platform cannot
// send it back itself; it keeps the evidence so that an administrator can arrange the refund.
import { receivedCents } from './club-payment-review.js';

const ACTION = 'payment_unmatched';
const LISTED = 100;
const word = (value, max) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

/** Keep one record per payment, however often it is read again. Never throws: settling other payments comes first. */
export function recordUnmatchedPayment(input) {
  try { return keepRecord(input); }
  catch { console.error('A marketplace payment that requires review could not be recorded'); return false; }
}

function keepRecord({ db, orderId, payment, problem: known, actor, now = Date.now }) {
  const paymentId = word(payment.id, 80), transactionId = word(payment.transactionId, 200);
  const amount = payment.amountReceivedBaseUnits;
  if (!paymentId || !transactionId || typeof amount !== 'string' || !/^[1-9]\d{0,35}$/.test(amount)) return false;
  if (db.prepare("SELECT 1 FROM marketplace_payments WHERE provider='nervixpay' AND payment_id=?").get(paymentId)
    || db.prepare("SELECT 1 FROM marketplace_commerce_events WHERE action=? AND json_extract(detail,'$.payment_id')=?").get(ACTION, paymentId)) return false;
  const problem = db.prepare('SELECT 1 FROM marketplace_payments WHERE order_id=?').get(orderId) ? 'second_payment' : known ?? 'wrong_payment';
  const detail = { order_id: orderId, payment_id: paymentId, transaction_id: transactionId, network: word(payment.network, 80),
    token: word(payment.currencyToken, 80), amount_base_units: amount, paid_at: word(payment.paidAt, 40), problem };
  db.prepare('INSERT INTO marketplace_commerce_events(actor,action,detail,created_at) VALUES (?,?,?,?)')
    .run(actor, ACTION, JSON.stringify(detail), new Date(now()).toISOString());
  console.warn('Marketplace payment requires review');
  return true;
}

/** Newest first, with who bought what from whom. A payment that was applied later is left out. */
export function unmatchedPayments(db) {
  // Without the marketplace there is nothing to list, and the rest of the page must still open.
  if (db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('marketplace_commerce_events','marketplace_payments')").get().n < 2) return [];
  return db.prepare(`SELECT e.id, e.detail, e.created_at AS found_at, o.product_id, o.price_cents, u.login AS buyer_login, p.display_name AS creator_name
    FROM marketplace_commerce_events e
    LEFT JOIN marketplace_orders o ON o.id=json_extract(e.detail,'$.order_id')
    LEFT JOIN users u ON u.id=o.buyer_user_id
    LEFT JOIN marketplace_publishers p ON p.id=o.publisher_id
    WHERE e.action=? AND NOT EXISTS (SELECT 1 FROM marketplace_payments m WHERE m.provider='nervixpay' AND m.payment_id=json_extract(e.detail,'$.payment_id'))
    ORDER BY e.id DESC LIMIT ?`).all(ACTION, LISTED)
    .map(({ detail, ...row }) => { const payment = JSON.parse(detail); return { ...row, ...payment, received_cents: receivedCents(payment) }; });
}
