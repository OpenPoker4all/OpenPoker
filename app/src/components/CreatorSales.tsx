import { appLocale } from '../lib/appLocale';
import { useCreatorAccount } from '../lib/useCreatorAccount';

const dollars = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);
const saleStatus = { paid: 'Paid', payment_review: 'In review', refunded: 'Refunded' };
const saleBadge = { paid: 'th-badge-live', payment_review: 'th-badge-review', refunded: 'th-badge-paused' };

/** What the creator's plugins sold, from verified payments only. */
export function CreatorSales({ userId }: { userId: number }) {
  const { account, error } = useCreatorAccount(userId);
  if (error) return <section className="op-sales" aria-label="Sales and earnings"><h3>Sales and earnings</h3><p role="alert">{error}</p></section>;
  // Sales need a publisher profile; the checklist below says how to get one.
  if (!account?.sales) return null;
  const { sales } = account;
  return <section className="op-sales" aria-label="Sales and earnings">
    <h3>Sales and earnings</h3>
    <div className="op-stats">
      <div><strong>{sales.paid_count}</strong> Paid sales</div>
      <div><strong>{dollars(sales.gross_cents)}</strong> Sales total</div>
      <div><strong>{dollars(sales.commission_cents)}</strong> Platform commission</div>
      <div><strong>{dollars(sales.net_cents)}</strong> After commission</div>
    </div>
    <p>Buyers pay your NervixPay merchant account directly. The commission comes from your publisher credits. Payment-provider fees are not included here.</p>
    {sales.review_count > 0 && <p role="status">{sales.review_count} payment(s) in review, {dollars(sales.review_cents)}. Not counted above.</p>}
    {sales.refunded_count > 0 && <p>{sales.refunded_count} refunded, {dollars(sales.refunded_cents)}. Not counted above.</p>}
    {sales.recent.length === 0 ? <p>No payments yet. A sale appears here once its payment is verified.</p> : <div className="th-table-wrap op-releases">
      <table className="th-table">
        <thead><tr><th>Plugin</th><th>Status</th><th>Price</th><th>Commission</th><th>Paid</th></tr></thead>
        <tbody>{sales.recent.map((sale, index) => <tr key={`${sale.paid_at}-${index}`}>
          <td data-label="Plugin"><strong>{sale.product_name}</strong></td>
          <td data-label="Status"><span className={`th-badge ${saleBadge[sale.status]}`}>{saleStatus[sale.status]}</span></td>
          <td data-label="Price">{dollars(sale.price_cents)}</td>
          <td data-label="Commission">{sale.status === 'paid' ? dollars(sale.commission_cents) : 'None'}</td>
          <td data-label="Paid">{new Date(sale.paid_at).toLocaleDateString(appLocale())}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
