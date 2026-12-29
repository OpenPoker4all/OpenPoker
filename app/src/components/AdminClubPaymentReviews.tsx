import { useState } from 'react';
import { adminOwnerApi, fmtLocalDate, usd, type ClubPaymentReview } from '../lib/admin-owner-api';

type Run = (label: string, fn: () => Promise<void>) => Promise<void>;
const chain = (network: string) => network === 'bnb' ? 'BNB Chain' : network === 'polygon' ? 'Polygon' : network;
const amountOf = (r: ClubPaymentReview) => r.received_cents === null ? `${r.amount_base_units} units of ${r.token}` : `${usd(r.received_cents)} in ${r.token}`;

/** Money that reached the merchant wallet for a club entry but opened nothing. NervixPay cannot send it back. */
export function AdminClubPaymentReviews({ reviews, busy, run }: { reviews: ClubPaymentReview[]; busy: boolean; run: Run }) {
  if (!reviews.length) return null;
  return (
    <div className="own-card" style={{ padding: 0 }}>
      <div style={{ padding: '10px 14px' }}><strong>Club payments that need a decision ({reviews.filter((r) => !r.resolved_at).length})</strong></div>
      <table className="admin-table">
        <thead><tr><th>Player</th><th>Club</th><th>Received</th><th>What happened</th><th>Action</th></tr></thead>
        <tbody>
          {reviews.map((r) => (
            <tr key={r.provider_order_id}>
              <td>#{r.user_id} {r.buyer_nick || r.buyer_login}</td>
              <td>{r.club_name || '—'}<div className="muted small">Order {r.order_id.slice(0, 8)}</div></td>
              <td>{amountOf(r)}<div className="muted small">{chain(r.network)} · {fmtLocalDate(r.paid_at)}</div><div className="muted small" style={{ overflowWrap: 'anywhere' }}>{r.transaction_id}</div></td>
              <td>{r.problem === 'second_payment' ? 'Paid again for an order that was already closed.' : `The amount or coin does not match the ${usd(r.fee_cents)} checkout, so no access was given.`}</td>
              <td>{r.resolved_at
                ? <span className="muted small">{r.resolution === 'refunded' ? `Refunded (${r.reference})` : 'Closed without a refund'} on {fmtLocalDate(r.resolved_at)}. {r.reason}</span>
                : <Decide review={r} busy={busy} run={run} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Decide({ review, busy, run }: { review: ClubPaymentReview; busy: boolean; run: Run }) {
  const [mode, setMode] = useState<'refunded' | 'dismissed' | null>(null), [reference, setReference] = useState(''), [reason, setReason] = useState(''), [sent, setSent] = useState(false);
  const player = review.buyer_nick || review.buyer_login || `#${review.user_id}`;
  if (!mode) return (
    <div className="own-actions" style={{ marginTop: 0 }}>
      <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => setMode('refunded')}>Record refund…</button>
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setMode('dismissed')}>Close without refund…</button>
    </div>
  );
  const refunding = mode === 'refunded';
  return (
    <form className="own-refund" aria-label={`Review payment from ${player}`} onSubmit={(e) => {
      e.preventDefault();
      void run(refunding ? 'Refund recorded' : 'Payment closed', async () => {
        await adminOwnerApi.nervixPayReviewClubPayment(review.provider_order_id, { resolution: mode, reason: reason.trim(), ...(refunding ? { reference: reference.trim(), sent } : {}) });
      });
    }}>
      <p>{refunding
        ? `Send ${amountOf(review)} on ${chain(review.network)} to ${player} from your own wallet, then record it here. This page cannot send it. Ask for a receiving address: an exchange may not accept money sent back to it.`
        : 'Use this only when no money is owed back. Nothing is sent and no access is given.'}</p>
      {refunding && <label>Refund transaction<input className="admin-input" required minLength={3} maxLength={160} value={reference} onChange={(e) => setReference(e.target.value)} /></label>}
      <label>Reason<input className="admin-input" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      {refunding && <label className="own-refund-check"><input type="checkbox" required checked={sent} onChange={(e) => setSent(e.target.checked)} />I have sent the money to {player}.</label>}
      <div className="own-actions">
        <button type="submit" className="btn btn-gold btn-sm" disabled={busy || (refunding && !sent)}>{refunding ? 'Record refund' : 'Close payment'}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setMode(null); setSent(false); }}>Cancel</button>
      </div>
    </form>
  );
}
