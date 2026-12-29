// SPDX-License-Identifier: AGPL-3.0-only
// A player can pay for Cash Chips and close the page. This reads each organizer's recent payments and applies
// the ones that belong to an open offer or session settlement, the same way "Verify payment" does.
import { createOrganizerPaymentReviews } from './organizer-payment-reviews.js';
import { findPayments } from './nervixpay-payment-search.js';

// Paid requests stay in the search for a day, so a second payment of the same checkout is seen.
const AFTER_PAID_MS = 24 * 60 * 60 * 1000;
// Why a payment was refused, when trying it again cannot help.
const PROBLEMS = { club_entry_payment_unverified: 'wrong_payment', receipt_conflict: 'second_payment',
  provider_payment_conflict: 'second_payment', transaction_conflict: 'second_payment' };
const PAYMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UNITS = /^[1-9][0-9]{0,35}$/;
const filled = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max;
const readable = (payment) => PAYMENT_ID.test(payment.id) && filled(payment.transactionId, 200) && filled(payment.network, 80)
  && filled(payment.currencyToken, 80) && UNITS.test(payment.amountReceivedBaseUnits) && Number.isFinite(Date.parse(payment.paidAt));

// A payment that waited for delivery stays in the search until its note says what became of it.
const UNDELIVERED = "SELECT request_id FROM organizer_payment_reviews WHERE problem='not_delivered' AND resolved_at IS NULL";

function searchedRequests(db, since) {
  return [
    ...db.prepare(`SELECT id,reference,organizer_id,user_id,'funding' kind FROM organizer_funding_requests
      WHERE payment_link_id IS NOT NULL AND (state='offered' OR (state='paid' AND updated_at>?) OR id IN (${UNDELIVERED}))`).all(since),
    ...db.prepare(`SELECT id,reference,organizer_id,user_id,'session' kind FROM organizer_session_credits
      WHERE payment_link_id IS NOT NULL AND (state='awaiting_payment' OR (state='paid' AND updated_at>?) OR id IN (${UNDELIVERED}))`).all(since),
  ];
}

/** Returns how many requests were settled. A merchant that cannot be reached is tried again on the next run. */
export async function pickUpOrganizerPayments({ db, funding, sessionCredit, providers, now = Date.now }) {
  const reviews = createOrganizerPaymentReviews({ db, now });
  const receipt = db.prepare(`SELECT 1 FROM organizer_funding_receipts WHERE provider_payment_id=?
    UNION ALL SELECT 1 FROM organizer_session_credit_receipts WHERE provider_payment_id=?`);
  const states = { funding: db.prepare("SELECT state='offered' open FROM organizer_funding_requests WHERE id=?"),
    session: db.prepare("SELECT state='awaiting_payment' open FROM organizer_session_credits WHERE id=?") };
  const byOrganizer = Map.groupBy(searchedRequests(db, new Date(now() - AFTER_PAID_MS).toISOString()), (row) => row.organizer_id);
  let settled = 0;

  function apply(row, payment) {
    if (receipt.get(payment.id, payment.id)) return;
    let problem = 'second_payment';
    // Read now, not when the search began: someone may have verified a payment while the merchant answered.
    if (states[row.kind].get(row.id).open) {
      try {
        (row.kind === 'funding' ? funding : sessionCredit).settle({ userId: row.user_id, id: row.id, payment });
        settled++;
        return;
      } catch (error) {
        if (!error?.status) throw error;
        problem = PROBLEMS[error.code] ?? 'not_delivered';
      }
    }
    if (!readable(payment)) { console.warn('Organizer payment could not be read', row.id); return; }
    const isNew = reviews.keep({ paymentId: payment.id, requestId: row.id, organizerId: row.organizer_id, userId: row.user_id, transactionId: payment.transactionId,
      network: payment.network, token: payment.currencyToken, amountBaseUnits: payment.amountReceivedBaseUnits, problem });
    if (isNew) console.warn('Organizer payment requires review', row.id, problem);
  }

  // Merchants are asked at the same time, so a slow one delays nobody else.
  await Promise.all([...byOrganizer].map(async ([organizerId, rows]) => {
    try {
      const provider = providers.forOrganizer(organizerId);
      if (!await provider.ready()) return;
      const byReference = new Map(rows.map((row) => [row.reference, row]));
      const found = await findPayments(provider, [...byReference.keys()], now);
      const listed = new Set(found.map((payment) => payment?.id));
      const waiting = await Promise.all(reviews.undelivered(organizerId).filter((id) => !listed.has(id)).map((id) => provider.payment(id).catch(() => null)));
      const payments = [...found, ...waiting]
        .filter((payment) => payment?.status === 'paid' && payment.test === false && byReference.has(payment.customerReference))
        .sort((a, b) => Date.parse(a.paidAt) - Date.parse(b.paidAt));
      for (const payment of payments) {
        try { apply(byReference.get(payment.customerReference), payment); }
        catch (error) { console.error('Organizer payment could not be applied', payment.id, error); }
      }
    } catch { console.warn('Organizer payment check unavailable', organizerId); }
  }));
  return settled;
}
