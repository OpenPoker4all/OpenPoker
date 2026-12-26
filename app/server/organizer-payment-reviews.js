// SPDX-License-Identifier: AGPL-3.0-only
// Money that reached an organizer's own merchant for Cash Chips but does not match what was owed: more than
// the price, a second payment, or a payment that could not be applied. It is in the organizer's wallet, so the
// organizer returns it and closes the note. The payer sees it too, so nobody's money goes unnoticed.
const MAX_REFERENCE = 200;
// The payer still sees a note closed without a refund for this long.
const DISMISSED_SHOWN_MS = 30 * 24 * 60 * 60 * 1000;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status, code: 'organizer_payment_review' }); };

export function createOrganizerPaymentReviews({ db, now = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS organizer_payment_reviews (
    provider_payment_id TEXT PRIMARY KEY, request_id TEXT NOT NULL, organizer_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
    transaction_id TEXT NOT NULL, network TEXT NOT NULL, token TEXT NOT NULL, amount_base_units TEXT NOT NULL,
    extra_cents INTEGER, problem TEXT NOT NULL CHECK(problem IN ('overpaid','second_payment','wrong_payment','not_delivered')),
    found_at TEXT NOT NULL, resolution TEXT CHECK(resolution IN ('refunded','dismissed','delivered')), reference TEXT, resolved_at TEXT
  );
  CREATE INDEX IF NOT EXISTS organizer_payment_reviews_open ON organizer_payment_reviews(organizer_id,user_id) WHERE resolved_at IS NULL;`);
  const stamp = () => new Date(now()).toISOString();
  const byId = (paymentId) => db.prepare('SELECT * FROM organizer_payment_reviews WHERE provider_payment_id=?').get(paymentId);
  const view = (row) => ({ paymentId: row.provider_payment_id, requestId: row.request_id, organizerId: row.organizer_id, userId: row.user_id,
    problem: row.problem, extraCents: row.extra_cents, network: row.network, token: row.token, transactionId: row.transaction_id, foundAt: row.found_at, resolution: row.resolution });

  /** Keep a payment for review. Reading it again changes nothing, unless it was waiting for delivery and now cannot be delivered. */
  function keep({ paymentId, requestId, organizerId, userId, transactionId, network, token, amountBaseUnits, problem, extraCents = null }) {
    return db.prepare(`INSERT INTO organizer_payment_reviews VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL)
      ON CONFLICT(provider_payment_id) DO UPDATE SET problem=excluded.problem
      WHERE problem='not_delivered' AND excluded.problem<>'not_delivered' AND resolved_at IS NULL`)
      .run(paymentId, requestId, organizerId, userId, transactionId, network, token, amountBaseUnits, extraCents, problem, stamp()).changes > 0;
  }
  /** A payment settled what was owed: remove its open note, and note anything paid on top. */
  function settled(row, verified) {
    db.prepare("DELETE FROM organizer_payment_reviews WHERE provider_payment_id=? AND resolved_at IS NULL").run(verified.providerOrderId);
    if (!verified.excessCents) return;
    keep({ paymentId: verified.providerOrderId, requestId: row.id, organizerId: row.organizer_id, userId: row.user_id, transactionId: verified.transactionId,
      network: verified.network, token: verified.token, amountBaseUnits: verified.amountBaseUnits, problem: 'overpaid', extraCents: verified.excessCents });
  }
  const open = (userId) => db.prepare(`SELECT * FROM organizer_payment_reviews
    WHERE (resolved_at IS NULL AND (organizer_id=? OR user_id=?)) OR (user_id=? AND resolution='dismissed' AND resolved_at>?)
    ORDER BY found_at,provider_payment_id`).all(userId, userId, userId, new Date(now() - DISMISSED_SHOWN_MS).toISOString()).map(view);
  const isPayment = (transactionId) => !!db.prepare(`SELECT 1 FROM organizer_payment_reviews WHERE transaction_id=? COLLATE NOCASE
    UNION ALL SELECT 1 FROM organizer_funding_receipts WHERE transaction_id=? COLLATE NOCASE`).get(transactionId, transactionId);

  /** Payments still waiting to be delivered, which the merchant's list of recent ones may no longer hold. */
  const undelivered = (organizerId) => db.prepare("SELECT provider_payment_id id FROM organizer_payment_reviews WHERE organizer_id=? AND problem='not_delivered' AND resolved_at IS NULL").all(organizerId).map((row) => row.id);

  function close({ organizerId, paymentId, resolution, reference }) {
    if (!['refunded', 'dismissed'].includes(resolution)) fail('Choose refunded or dismissed.');
    const row = byId(String(paymentId));
    if (!row || row.organizer_id !== organizerId) fail('Payment not found.', 404);
    if (row.resolved_at) fail('This payment was already reviewed.', 409);
    if (row.problem === 'not_delivered') fail('This payment is still being delivered.', 409);
    const sent = resolution === 'refunded' ? String(reference ?? '').trim() : null;
    if (sent !== null && (!sent || sent.length > MAX_REFERENCE)) fail('Enter the transaction of the refund you sent.');
    if (sent !== null && isPayment(sent)) fail('That is a player\'s payment. Enter the transaction of the refund you sent.');
    db.prepare('UPDATE organizer_payment_reviews SET resolution=?,reference=?,resolved_at=? WHERE provider_payment_id=? AND resolved_at IS NULL').run(resolution, sent, stamp(), row.provider_payment_id);
    return { paymentId: row.provider_payment_id, resolution };
  }
  return { keep, settled, open, undelivered, close };
}
