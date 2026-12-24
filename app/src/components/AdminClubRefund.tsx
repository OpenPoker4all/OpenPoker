import { useState } from 'react';
import { adminOwnerApi, usd } from '../lib/admin-owner-api';

type Order = { id: string; user_id: number; buyer_nick: string; club_name: string; organizer_nick: string; refund_due_cents: number; network: string; token: string };

/** Records a refund the owner sent from their own wallet; NervixPay cannot send money back. */
export function AdminClubRefund({ order, busy, run }: { order: Order; busy: boolean; run: (label: string, fn: () => Promise<void>) => Promise<void> }) {
  // The amount is fixed when the form opens, so a refresh cannot change what the owner confirms having sent.
  const [due, setDue] = useState(0), [reference, setReference] = useState(''), [reason, setReason] = useState(''), [sent, setSent] = useState(false);
  if (!due) return <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setDue(order.refund_due_cents)}>Refund…</button>;
  const amount = usd(due), asset = `${order.token} on ${order.network === 'bnb' ? 'BNB Chain' : order.network === 'polygon' ? 'Polygon' : order.network}`;
  return (
    <form className="own-refund" aria-label={`Refund ${order.buyer_nick}`} onSubmit={(e) => {
      e.preventDefault();
      void run('Refund recorded', async () => {
        await adminOwnerApi.nervixPayRefundClubOrder(order.id, { amountCents: due, reference: reference.trim(), reason: reason.trim(), sent });
      });
    }}>
      <p><strong>1. Send {amount} in {asset}</strong> from your own wallet. This page cannot send it. Ask {order.buyer_nick} for a receiving address: an exchange may not accept money sent back to it.</p>
      <p><strong>2. Record it here.</strong> {order.buyer_nick} loses access to {order.club_name || order.organizer_nick} unless another payment, a subscription or a free approval still stands, and the creator share and the organizer's unused fee credit are taken back. This cannot be undone.</p>
      {order.refund_due_cents !== due && <p role="alert">The player used a coupon since you opened this. {usd(order.refund_due_cents)} is due now. If you have not sent the money yet, cancel and open the refund again.</p>}
      <label>Refund transaction<input className="admin-input" required minLength={3} maxLength={160} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
      <label>Reason<input className="admin-input" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <label className="own-refund-check"><input type="checkbox" required checked={sent} onChange={(e) => setSent(e.target.checked)} />I have sent {amount} to {order.buyer_nick}.</label>
      <div className="own-actions">
        <button type="submit" className="btn btn-gold btn-sm" disabled={busy || !sent}>Record refund</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setDue(0); setSent(false); }}>Cancel</button>
      </div>
    </form>
  );
}
