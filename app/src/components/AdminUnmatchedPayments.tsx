import { fmtLocalDate, usd, type UnmatchedMarketplacePayment } from '../lib/admin-owner-api';

const chain = (network: string | null) => network === 'bnb' ? 'BNB Chain' : network === 'polygon' ? 'Polygon' : network || 'Unknown network';

/** Money that reached a creator's wallet for a marketplace order but gave the buyer nothing. */
export function AdminUnmatchedPayments({ payments }: { payments: UnmatchedMarketplacePayment[] }) {
  if (!payments.length) return null;
  return (
    <div className="own-card" style={{ padding: 0 }}>
      <div style={{ padding: '10px 14px' }}>
        <strong>Marketplace payments that matched no open order ({payments.length})</strong>
        <p className="muted small">The money is in the creator's wallet. Ask the creator to refund the buyer.</p>
      </div>
      <table className="admin-table">
        <thead><tr><th>Buyer</th><th>Creator</th><th>Received</th><th>What happened</th></tr></thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <td>{p.buyer_login || 'Unknown'}<div className="muted small">{p.product_id || 'Unknown product'} · order {p.order_id.slice(0, 8)}</div></td>
              <td>{p.creator_name || 'Unknown'}</td>
              <td>{p.received_cents === null ? `${p.amount_base_units} units of ${p.token}` : `${usd(p.received_cents)} in ${p.token}`}
                <div className="muted small">{chain(p.network)} · {fmtLocalDate(p.paid_at || p.found_at)}</div>
                <div className="muted small" style={{ overflowWrap: 'anywhere' }}>{p.transaction_id}</div></td>
              <td>{p.problem === 'second_payment' ? 'Paid again for an order that was already paid.'
                : p.problem === 'seen_late' ? 'Paid in time, but found more than a day after the checkout ended, so no access was given.'
                : `The amount or coin does not match the ${p.price_cents === null ? '' : `${usd(p.price_cents)} `}checkout, so no access was given.`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
