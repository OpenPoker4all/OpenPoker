-- Run on a consistent offline snapshot with sqlite3 -readonly.
-- Amounts are historical grants, never a remaining restricted balance.
WITH receipts AS (
  SELECT o.organizer_id, o.reference, o.status, o.fee_cents AS quoted_fee, p.fee_cents AS paid_fee,
    (o.fee_cents - o.fee_cents / 5) AS organizer_gross, p.outcome, p.organizer_bonus_chips AS amount
  FROM club_entry_orders o LEFT JOIN club_entry_payments p ON o.id = p.order_id
  WHERE o.status = 'settled' OR p.outcome = 'settled'
), grants AS (
  SELECT organizer_id, reference, amount, from_account, to_account
  FROM organizer_chip_journals WHERE kind = 'club_entry_bonus'
), keys AS (
  SELECT organizer_id, reference FROM receipts
  UNION SELECT organizer_id, reference FROM grants
)
SELECT k.organizer_id, k.reference, r.amount AS receipt_chips, g.amount AS granted_chips,
  CASE WHEN r.reference IS NULL THEN 'grant without settled receipt'
       WHEN r.outcome IS NULL THEN 'settled order without payment'
       WHEN r.outcome <> r.status THEN 'order and payment statuses disagree'
       WHEN g.reference IS NULL THEN 'settled receipt without grant'
       WHEN r.amount <> g.amount THEN 'amount mismatch'
       WHEN r.quoted_fee <> r.paid_fee THEN 'receipt fee differs from quote'
       WHEN r.amount <> (r.organizer_gross - r.organizer_gross / 5) * 100
         THEN 'review against current bonus formula'
       WHEN g.from_account IS NOT NULL OR g.to_account IS NOT ('wallet:' || k.organizer_id)
         THEN 'unexpected grant accounts'
       ELSE 'matched historical grant' END AS finding
FROM keys k LEFT JOIN receipts r USING (organizer_id, reference)
LEFT JOIN grants g USING (organizer_id, reference)
ORDER BY k.organizer_id, k.reference;
