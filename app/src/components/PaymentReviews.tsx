import { useState } from 'react';
import type { PaymentReview } from '../lib/organizer-funding-api';
import { appLocale } from '../lib/appLocale';

const usd = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);

function problemText({ problem, extraCents }: PaymentReview) {
  if (problem === 'overpaid') return `The chips were delivered. ${usd(extraCents ?? 0)} more than the price was paid.`;
  if (problem === 'second_payment') return 'This request was already paid. This is a second payment.';
  if (problem === 'wrong_payment') return 'This payment does not match the checkout, so no chips were delivered.';
  return 'This payment arrived, but the chips cannot be delivered yet. It is tried again automatically.';
}

function advice({ problem, resolution }: PaymentReview) {
  if (resolution) return 'The organizer closed this without a refund. If you did not agree, contact support.';
  if (problem === 'not_delivered') return 'Contact support if this does not clear.';
  return 'The money is with the organizer. Ask them to return it.';
}

/** Payments the organizer received that do not match what was owed. Both sides see them; the organizer closes them. */
export function PaymentReviews({ rows, userId, disabled, onClose }: {
  rows: PaymentReview[]; userId: number; disabled: boolean;
  onClose: (paymentId: string, body: { resolution: 'refunded' | 'dismissed'; reference?: string }) => Promise<unknown>;
}) {
  const [references, setReferences] = useState<Record<string, string>>({});
  if (!rows.length) return null;
  return <section aria-label="Payments to check">
    <h4>Payments to check</h4>
    <ul className="mp-account-list">{rows.map(row => {
      const owner = row.organizerId === userId, reference = (references[row.paymentId] || '').trim();
      return <li key={row.paymentId}>
        <p>{problemText(row)}</p>
        {!owner && <p>{advice(row)}</p>}
        <p>{owner && `Player #${row.userId} · `}{row.token} · {row.network} · {row.transactionId}</p>
        {owner && row.problem !== 'not_delivered' && <form onSubmit={e => { e.preventDefault(); void onClose(row.paymentId, { resolution: 'refunded', reference }); }}>
          <label>Transaction of the refund you sent<input className="admin-input" required maxLength={200} value={references[row.paymentId] || ''} onChange={e => setReferences({ ...references, [row.paymentId]: e.target.value })} /></label>
          <div className="ow-actions">
            <button className="mp-button mp-button-primary" disabled={disabled || !reference}>I returned the money</button>
            <button type="button" className="mp-button mp-button-secondary" disabled={disabled} onClick={() => { if (window.confirm('Close this note without a refund? Do this only if you and the player agreed.')) void onClose(row.paymentId, { resolution: 'dismissed' }); }}>Close without a refund</button>
          </div>
        </form>}
      </li>;
    })}</ul>
  </section>;
}
