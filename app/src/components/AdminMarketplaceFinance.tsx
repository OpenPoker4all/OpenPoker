import { useI18n } from '../lib/i18n';
import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { marketplaceCommerceApi, type CommerceAdminData, type CommerceOrder, type PaymentProof, type PublisherStatus } from '../lib/marketplace-commerce-api';
import { MANAGEMENT_PRODUCT_IDS, marketplacePrice, type MarketplaceProduct } from '../lib/marketplace-api';
import { organizerBillingApi, type ServiceCreditRefund, type PromoAudience, type CreditPromo } from '../lib/organizer-billing-api';
import '../marketplace-finance.css';
import { appLocale } from '../lib/appLocale';

const dollars = (cents: number) => new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format(cents / 100);
const dates = (value: string) => new Intl.DateTimeFormat(appLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const publisherLabels: Record<PublisherStatus, string> = { pending: 'Under review', approved: 'Approved', suspended: 'Suspended', rejected: 'Rejected' };
const orderLabels: Record<CommerceOrder['status'], string> = { awaiting_payment: 'Awaiting payment', paid: 'Paid', expired: 'Expired', cancelled: 'Cancelled', payment_review: 'Payment under review', refunded: 'Refunded' };
const failureText = (failure: unknown) => failure instanceof Error ? failure.message : 'Operation failed.';
const emptyProof: PaymentProof = { providerOrderId: '', merchantId: '', network: '', token: '', amountBaseUnits: '' };

function centsFromInput(value: string) {
  const clean = value.trim().replace(',', '.');
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(clean)) throw new Error('Enter a positive USD amount with up to two decimal places.');
  const [whole, fraction = ''] = clean.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (cents <= 0) throw new Error('The amount must be greater than zero.');
  return cents;
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="mf-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function proofFromOrder(order: CommerceOrder): PaymentProof {
  const binding = order.payment_binding;
  return binding ? { providerOrderId: binding.provider_order_id, merchantId: binding.merchant_id, network: binding.network, token: binding.token, amountBaseUnits: binding.amount_base_units } : { ...emptyProof, merchantId: order.seller_merchant_id };
}

/** Records verified off-platform evidence; no action here sends or refunds funds. */
export function AdminMarketplaceFinance({ products, onDirtyChange, initialOrder }: {
  products: MarketplaceProduct[]; onDirtyChange?: (dirty: boolean) => void; initialOrder?: { buyerUserId: number; productId: string };
}) {
  const { t } = useI18n();
  const [data, setData] = useState<CommerceAdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const [step, setStep] = useState<'publishers' | 'offers' | 'orders'>(initialOrder ? 'orders' : 'publishers');
  const [publisherId, setPublisherId] = useState('');
  const [orderId, setOrderId] = useState('');
  const [publisherForm, setPublisherForm] = useState({ ownerUserId: '', displayName: '', kind: 'individual' as 'individual' | 'company', nervixpayMerchantId: '' });
  const [reviewStatus, setReviewStatus] = useState<Exclude<PublisherStatus, 'pending'>>('approved');
  const [reviewReason, setReviewReason] = useState('');
  const [credits, setCredits] = useState({ amount: '', reference: '', transactionId: '', kind: 'confirmed_topup' as 'confirmed_topup' | 'adjustment', verified: false });
  const [organizerCredit, setOrganizerCredit] = useState({ userId: '', amount: '', reference: '', transactionId: '', verified: false });
  const [serviceRefunds, setServiceRefunds] = useState<ServiceCreditRefund[]>([]);
  const [serviceRefund, setServiceRefund] = useState({ userId: '', originalReference: '', amount: '', reason: '', verified: false });
  const [serviceRefundKey, setServiceRefundKey] = useState(() => crypto.randomUUID());
  const [refundActions, setRefundActions] = useState<Record<string, { externalReference: string; cancelReason: string; paidVerified: boolean; cancelVerified: boolean }>>({});
  const [offerProduct, setOfferProduct] = useState('');
  const [buyerId, setBuyerId] = useState(initialOrder ? String(initialOrder.buyerUserId) : '');
  const [orderProduct, setOrderProduct] = useState(initialOrder?.productId || '');
  const [orderKey, setOrderKey] = useState(() => crypto.randomUUID());
  const [proof, setProof] = useState<PaymentProof>(emptyProof);
  const [paymentId, setPaymentId] = useState('');
  const [paidAt, setPaidAt] = useState('');
  const [paymentVerified, setPaymentVerified] = useState(false);
  const [releaseReason, setReleaseReason] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const [refundVerified, setRefundVerified] = useState(false);
  const publisher = data?.publishers.find((entry) => entry.id === publisherId);
  const selectedOrder = data?.orders.find((entry) => entry.id === orderId);
  const eligibleProducts = products.filter((product) => MANAGEMENT_PRODUCT_IDS.has(product.id) && product.status === 'available' && product.currency === 'USD' && ['one_time', 'monthly', 'yearly'].includes(product.pricing) && product.price_cents !== null && product.price_cents > 0);
  const saleProducts = eligibleProducts.filter((product) => data?.offers.some((offer) => offer.product_id === product.id && data.publishers.some((entry) => entry.id === offer.publisher_id && entry.status === 'approved')));
  const selectedProduct = products.find((product) => product.id === orderProduct);
  const productName = (id: string) => products.find((product) => product.id === id)?.name || id;
  const isDirty = Boolean(publisherForm.ownerUserId || publisherForm.displayName || publisherForm.nervixpayMerchantId || credits.amount || credits.reference || credits.transactionId || organizerCredit.userId || organizerCredit.amount || organizerCredit.reference || organizerCredit.transactionId || serviceRefund.userId || serviceRefund.originalReference || serviceRefund.amount || serviceRefund.reason || Object.values(refundActions).some((value) => value.externalReference || value.cancelReason) || reviewReason || offerProduct || buyerId || paymentId || paidAt || releaseReason || refundReference || (selectedOrder && !selectedOrder.payment_binding && proof.providerOrderId));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [next, refundData] = await Promise.all([marketplaceCommerceApi.get(), organizerBillingApi.refunds()]);
      if (!mounted.current) return;
      setData(next);
      setServiceRefunds(refundData.refunds || []);
      setPublisherId((current) => next.publishers.some((entry) => entry.id === current) ? current : next.publishers[0]?.id || '');
    } finally { if (mounted.current) setLoading(false); }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load().catch((failure) => { if (mounted.current) setError(failureText(failure)); });
    return () => { mounted.current = false; };
  }, [load]);
  useEffect(() => { onDirtyChange?.(isDirty || Boolean(busy)); return () => onDirtyChange?.(false); }, [isDirty, busy, onDirtyChange]);

  const run = async (key: string, action: () => Promise<unknown>, success: string) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(key); setError(''); setNotice('');
    try {
      await action();
      if (!mounted.current) return;
      setNotice(success);
      try { await load(); }
      catch (failure) {
        if (mounted.current) setError(`Saved, but the list did not refresh. Select Refresh to check the result. ${failureText(failure)}`);
      }
    } catch (failure) { if (mounted.current) setError(failureText(failure)); }
    finally { busyRef.current = false; if (mounted.current) setBusy(''); }
  };
  const updateServiceRefund = (patch: Partial<typeof serviceRefund>) => {
    setServiceRefund((value) => ({ ...value, ...patch, verified: false }));
    setServiceRefundKey(crypto.randomUUID());
  };

  const selectOrder = (order: CommerceOrder) => {
    if (busyRef.current) return;
    if ((paymentId || paidAt || releaseReason || refundReference || (selectedOrder && !selectedOrder.payment_binding && proof.providerOrderId)) && !window.confirm(t('Discard unsaved payment details and open another order?'))) return;
    setOrderId(order.id); setProof(proofFromOrder(order)); setPaymentId(''); setPaidAt(''); setPaymentVerified(false); setReleaseReason(''); setRefundReference(''); setRefundVerified(false); setError(''); setNotice('');
  };
  const selectPublisher = (id: string) => {
    if (id === publisherId || busyRef.current) return;
    if ((credits.amount || credits.reference || credits.transactionId || reviewReason) && !window.confirm(t('Discard unsaved changes for this publisher?'))) return;
    setPublisherId(id); setCredits({ amount: '', reference: '', transactionId: '', kind: 'confirmed_topup', verified: false }); setReviewReason(''); setReviewStatus('approved');
  };
  const createPublisher = (event: FormEvent) => {
    event.preventDefault();
    void run('publisher', async () => {
      await marketplaceCommerceApi.createPublisher({ ...publisherForm, ownerUserId: Number(publisherForm.ownerUserId) });
      setPublisherForm({ ownerUserId: '', displayName: '', kind: 'individual', nervixpayMerchantId: '' });
    }, 'Publisher created. Review the account and link its offers next.');
  };
  const reserveOrder = (event: FormEvent) => {
    event.preventDefault();
    void run('order', async () => {
      const result = await marketplaceCommerceApi.reserveOrder({ buyerUserId: Number(buyerId), productId: orderProduct, idempotencyKey: orderKey });
      setOrderId(result.order.id); setProof(proofFromOrder(result.order));
      setPaymentId(''); setPaidAt(''); setPaymentVerified(false); setReleaseReason(''); setRefundReference(''); setRefundVerified(false);
      setBuyerId(''); setOrderProduct(''); setOrderKey(crypto.randomUUID());
    }, 'Order reserved. Commission credits are on hold. Verify the buyer’s payment before activation.');
  };

  return <section className="mf-root" aria-label="Marketplace finance" aria-busy={Boolean(busy)}><fieldset className="mf-fieldset" disabled={Boolean(busy)}>
    <div className="mf-heading"><div><span className="ma-eyebrow">PAYMENTS AND ACTIVATIONS</span><h3>Sales management</h3></div><button type="button" className="ma-button ma-button-secondary" disabled={loading || Boolean(busy)} onClick={() => void load().catch((failure) => setError(failureText(failure)))}>Refresh</button></div>
    <p className="mf-intro">Record publishers, commission credits and verified orders. Verify payments in NervixPay before recording them here. These controls do not transfer funds or issue refunds.</p>
    <div className="mf-economics"><div><strong>100%</strong><span>of the buyer’s payment goes directly to the publisher</span></div><div><strong>20%</strong><span>commission reserved from publisher credits</span></div><div><strong>Separate</strong><span>from chips, NervixPay fees and player balances</span></div></div>
    {error && <div className="ma-notice ma-notice-error" role="alert">{error}</div>}
    {notice && <div className="ma-notice ma-notice-success" role="status">{notice}</div>}
    <CreditPromotions />
    <details className="mf-panel mf-organizer-credits"><summary>Organizer service credits</summary><p className="mf-help">Record only independently verified USD funding. Use the provider’s unique receipt reference. This form does not transfer funds or issue refunds.</p><form onSubmit={(event) => { event.preventDefault(); void run('organizer-credit', async () => { if (!organizerCredit.verified) throw new Error('Confirm that you independently verified the funding.'); await organizerBillingApi.credit(Number(organizerCredit.userId), centsFromInput(organizerCredit.amount), organizerCredit.reference.trim(), organizerCredit.transactionId.trim()); setOrganizerCredit({ userId: '', amount: '', reference: '', transactionId: '', verified: false }); }, 'Organizer service credits recorded.'); }}>
      <div className="mf-form-grid"><Field label="User ID"><input type="number" min={1} step={1} required value={organizerCredit.userId} onChange={(event) => setOrganizerCredit((value) => ({ ...value, userId: event.target.value, verified: false }))} /></Field><Field label="Verified amount in USD"><input required inputMode="decimal" placeholder="100.00" value={organizerCredit.amount} onChange={(event) => setOrganizerCredit((value) => ({ ...value, amount: event.target.value, verified: false }))} /></Field></div>
      <Field label="Unique provider receipt reference"><input required maxLength={160} value={organizerCredit.reference} onChange={(event) => setOrganizerCredit((value) => ({ ...value, reference: event.target.value, verified: false }))} /></Field>
      <Field label="Transaction hash"><input required placeholder="0x…" pattern="\s*0[xX][0-9a-fA-F]{64}\s*" title="0x followed by 64 characters" autoComplete="off" value={organizerCredit.transactionId} onChange={(event) => setOrganizerCredit((value) => ({ ...value, transactionId: event.target.value, verified: false }))} /></Field>
      <label className="mf-check"><input type="checkbox" required checked={organizerCredit.verified} onChange={(event) => setOrganizerCredit((value) => ({ ...value, verified: event.target.checked }))} /><span>I independently verified the USD funding, user, amount and provider receipt.</span></label><button className="ma-button ma-button-primary" disabled={Boolean(busy)}>{busy === 'organizer-credit' ? 'Recording…' : 'Record organizer credits'}</button>
    </form>
      <hr />
      <h4>Manual service credit refunds</h4>
      <p className="mf-help">Reserve the refund before paying externally. This immediately reduces available credits. Mark it paid only after independently verifying the external payment. Cancel only unpaid refunds to restore reserved credits. This process does not transfer funds or automatically refund used services, Cash Chips or subscriptions.</p>
      <form onSubmit={(event) => { event.preventDefault(); if (!serviceRefund.verified) { setError('Confirm that you reviewed the request before reserving credits.'); return; } const amountCents = centsFromInput(serviceRefund.amount); if (!window.confirm(t('Reserve {amount} from the available credits of user #{id} before issuing an external refund?').replace('{amount}', () => String(dollars(amountCents))).replace('{id}', () => String(serviceRefund.userId)))) return; void run('service-refund-reserve', async () => { await organizerBillingApi.reserveRefund({ userId: Number(serviceRefund.userId), originalReference: serviceRefund.originalReference.trim(), amountCents, requestId: serviceRefundKey, reason: serviceRefund.reason.trim() }); setServiceRefund({ userId: '', originalReference: '', amount: '', reason: '', verified: false }); setServiceRefundKey(crypto.randomUUID()); }, 'Refund reserved. Pay externally and confirm only after verification.'); }}>
        <div className="mf-form-grid"><Field label="User ID"><input type="number" min={1} step={1} required value={serviceRefund.userId} onChange={(event) => updateServiceRefund({ userId: event.target.value })} /></Field><Field label="Amount to reserve in USD"><input required inputMode="decimal" placeholder="9.00" value={serviceRefund.amount} onChange={(event) => updateServiceRefund({ amount: event.target.value })} /></Field></div>
        <Field label="Original funding receipt"><input required maxLength={160} value={serviceRefund.originalReference} onChange={(event) => updateServiceRefund({ originalReference: event.target.value })} /></Field>
        <Field label="Refund reason"><input required minLength={3} maxLength={1000} value={serviceRefund.reason} onChange={(event) => updateServiceRefund({ reason: event.target.value })} /></Field>
        <label className="mf-check"><input type="checkbox" required checked={serviceRefund.verified} onChange={(event) => setServiceRefund((value) => ({ ...value, verified: event.target.checked }))} /><span>I verified the user, original receipt, amount and reason. Reserving credits reduces the available balance without sending money.</span></label>
        <button className="ma-button ma-button-secondary" disabled={Boolean(busy)}>{busy === 'service-refund-reserve' ? 'Reserving…' : 'Reserve refund before external payment'}</button>
      </form>
      <h5>Recent refunds</h5>
      {!serviceRefunds.length ? <p className="mf-help">No service credit refunds.</p> : <ul className="mp-account-list">{serviceRefunds.slice(0, 20).map((refund) => { const action = refundActions[refund.request_id] || { externalReference: '', cancelReason: '', paidVerified: false, cancelVerified: false }; const reserved = refund.status === 'reserved'; return <li key={refund.request_id}><div className="mp-account-row"><strong>{dollars(refund.amount_cents)} · user #{refund.user_id}</strong><span>{refund.status}</span></div><p>Funding <code>{refund.original_reference}</code> · request <code>{refund.request_id}</code><br />Reason {refund.reason}{refund.external_reference ? <><br />External payment <code>{refund.external_reference}</code></> : null}</p>{reserved && <div className="mf-form-grid"><form onSubmit={(event) => { event.preventDefault(); if (!action.paidVerified) { setError('Confirm that you verified the external payment.'); return; } if (!window.confirm(t('Confirm that external refund {ref} was paid and independently verified? This action does not send money.').replace('{ref}', () => String(action.externalReference)))) return; void run(`service-refund-paid:${refund.request_id}`, async () => { await organizerBillingApi.markRefundPaid(refund.request_id, action.externalReference.trim()); setRefundActions((current) => { const next = { ...current }; delete next[refund.request_id]; return next; }); }, 'Verified external refund marked as paid.'); }}><Field label="External payment reference"><input required maxLength={160} value={action.externalReference} onChange={(event) => setRefundActions((current) => ({ ...current, [refund.request_id]: { ...action, externalReference: event.target.value, paidVerified: false } }))} /></Field><label className="mf-check"><input type="checkbox" required checked={action.paidVerified} onChange={(event) => setRefundActions((current) => ({ ...current, [refund.request_id]: { ...action, paidVerified: event.target.checked } }))} /><span>I independently verified the external payment to the user. This form only records proof.</span></label><button className="ma-button ma-button-secondary" disabled={Boolean(busy)}>Record verified external payment</button></form><form onSubmit={(event) => { event.preventDefault(); if (!action.cancelVerified) { setError('Confirm that the external refund remains unpaid.'); return; } if (!window.confirm(t('Cancel request {id} and restore {amount} to available credits?').replace('{amount}', () => String(dollars(refund.amount_cents))).replace('{id}', () => String(refund.request_id)))) return; void run(`service-refund-cancel:${refund.request_id}`, async () => { await organizerBillingApi.cancelRefund(refund.request_id, action.cancelReason.trim()); setRefundActions((current) => { const next = { ...current }; delete next[refund.request_id]; return next; }); }, 'Unpaid reservation cancelled and credits restored.'); }}><Field label="Cancellation reason"><input required minLength={3} maxLength={1000} value={action.cancelReason} onChange={(event) => setRefundActions((current) => ({ ...current, [refund.request_id]: { ...action, cancelReason: event.target.value, cancelVerified: false } }))} /></Field><label className="mf-check"><input type="checkbox" required checked={action.cancelVerified} onChange={(event) => setRefundActions((current) => ({ ...current, [refund.request_id]: { ...action, cancelVerified: event.target.checked } }))} /><span>I confirm that no external refund was paid and I verified the cancellation reason.</span></label><button className="ma-button ma-button-secondary" disabled={Boolean(busy)}>Cancel unpaid reservation</button></form></div>}</li>; })}</ul>}
    </details>
    {!data ? <p role="status">{loading ? 'Loading sales records…' : 'Financial data unavailable. Try reloading.'}</p> : <>
      <div className="mf-steps" aria-label="Sales management steps">{([['publishers', '1', 'Publishers and credits'], ['offers', '2', 'Offers'], ['orders', '3', 'Orders and activations']] as const).map(([id, number, title]) => <button type="button" key={id} disabled={Boolean(busy)} aria-pressed={step === id} className={step === id ? 'is-active' : ''} onClick={() => setStep(id)}><b>{number}</b>{title}</button>)}</div>

      {step === 'publishers' && <div className="mf-layout">
        <aside className="mf-side"><h4>Registered publishers</h4>{!data.publishers.length ? <p>No publishers yet. Create the first publisher account.</p> : data.publishers.map((entry) => <button key={entry.id} type="button" className={`mf-list-item${publisherId === entry.id ? ' is-selected' : ''}`} disabled={Boolean(busy)} onClick={() => selectPublisher(entry.id)}><strong>{entry.display_name}</strong><span>{publisherLabels[entry.status]} · {entry.kind === 'company' ? 'Company' : 'Individual'}</span><small>{entry.balance ? `${dollars(entry.balance.available_cents)} disponibile` : 'Balance unavailable'}</small></button>)}</aside>
        <div className="mf-main">
          <details className="mf-panel" open={!data.publishers.length}><summary>Register a publisher</summary><form onSubmit={createPublisher}>
            <div className="mf-form-grid"><Field label="Owner user ID"><input type="number" min={1} step={1} required value={publisherForm.ownerUserId} onChange={(event) => setPublisherForm((value) => ({ ...value, ownerUserId: event.target.value }))} /></Field><Field label="Publisher type"><select value={publisherForm.kind} onChange={(event) => setPublisherForm((value) => ({ ...value, kind: event.target.value as 'individual' | 'company' }))}><option value="individual">Individual</option><option value="company">Company</option></select></Field><Field label="Public name"><input required maxLength={120} value={publisherForm.displayName} onChange={(event) => setPublisherForm((value) => ({ ...value, displayName: event.target.value }))} /></Field><Field label="NervixPay merchant ID" hint="Use the verified merchant ID. Never enter secret keys."><input required maxLength={160} value={publisherForm.nervixpayMerchantId} onChange={(event) => setPublisherForm((value) => ({ ...value, nervixpayMerchantId: event.target.value }))} /></Field></div>
            <button className="ma-button ma-button-primary" disabled={Boolean(busy)}>{busy === 'publisher' ? 'Creating…' : 'Create publisher'}</button>
          </form></details>
          {publisher && <>
            <section className="mf-panel"><div className="mf-panel-title"><h4>{publisher.display_name}</h4><span className="mf-status">{publisherLabels[publisher.status]}</span></div><p className="mf-meta">User #{publisher.owner_user_id} · Merchant ID <code>{publisher.nervixpay_merchant_id}</code></p>
              <div className="mf-balances"><div><span>Recorded balance</span><strong>{dollars(publisher.balance?.posted_cents || 0)}</strong></div><div><span>Reserved</span><strong>{dollars(publisher.balance?.reserved_cents || 0)}</strong></div><div><span>Available</span><strong>{dollars(publisher.balance?.available_cents || 0)}</strong></div></div>
              <form onSubmit={(event) => { event.preventDefault(); void run('review', async () => { await marketplaceCommerceApi.reviewPublisher(publisher.id, { status: reviewStatus, reason: reviewReason }); setReviewReason(''); }, 'Publisher status updated.'); }}><div className="mf-form-grid"><Field label="Review decision"><select value={reviewStatus} onChange={(event) => setReviewStatus(event.target.value as Exclude<PublisherStatus, 'pending'>)}><option value="approved">Approve</option><option value="suspended">Suspend sales</option><option value="rejected">Reject</option></select></Field><Field label="Reason for decision"><input required minLength={3} maxLength={1000} value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} /></Field></div><button className="ma-button ma-button-secondary" disabled={Boolean(busy)}>Record decision</button></form>
              <p className="mf-help">Approving a publisher does not automatically approve a plugin. Suspending sales preserves paid orders.</p>
            </section>
            <section className="mf-panel"><h4>Record commission credits</h4><p className="mf-help">Verify the top-up first. A unique reference prevents duplicate entries.</p><form onSubmit={(event) => { event.preventDefault(); void run('credit', async () => { if (!credits.verified) throw new Error('Confirm that you verified the top-up or adjustment.'); await marketplaceCommerceApi.creditPublisher(publisher.id, { amountCents: centsFromInput(credits.amount), reference: credits.reference, kind: credits.kind, ...(credits.kind === 'confirmed_topup' ? { transactionId: credits.transactionId.trim() } : {}) }); setCredits({ amount: '', reference: '', transactionId: '', kind: 'confirmed_topup', verified: false }); }, 'Credits recorded in the publisher ledger.'); }}>
              <div className="mf-form-grid"><Field label="Amount in USD"><input required inputMode="decimal" placeholder="100.00" value={credits.amount} onChange={(event) => setCredits((value) => ({ ...value, amount: event.target.value, verified: false }))} /></Field><Field label="Entry type"><select value={credits.kind} onChange={(event) => setCredits((value) => ({ ...value, kind: event.target.value as 'confirmed_topup' | 'adjustment', verified: false }))}><option value="confirmed_topup">Confirmed top-up</option><option value="adjustment">Documented adjustment</option></select></Field></div>
              <Field label="Unique receipt or adjustment reference"><input required maxLength={160} value={credits.reference} onChange={(event) => setCredits((value) => ({ ...value, reference: event.target.value, verified: false }))} /></Field>
              {credits.kind === 'confirmed_topup' && <Field label="Transaction hash"><input required placeholder="0x…" pattern="\s*0[xX][0-9a-fA-F]{64}\s*" title="0x followed by 64 characters" autoComplete="off" value={credits.transactionId} onChange={(event) => setCredits((value) => ({ ...value, transactionId: event.target.value, verified: false }))} /></Field>}
              <label className="mf-check"><input type="checkbox" required checked={credits.verified} onChange={(event) => setCredits((value) => ({ ...value, verified: event.target.checked }))} /><span>I verified proof of payment or the reason for the adjustment. This entry does not request payment.</span></label><button className="ma-button ma-button-primary" disabled={Boolean(busy)}>Record credits</button>
            </form></section>
          </>}
        </div>
      </div>}

      {step === 'offers' && <div className="mf-layout"><aside className="mf-side"><h4>Linked offers</h4>{!data.offers.length ? <p>No linked offers.</p> : data.offers.map((offer) => <div key={offer.product_id} className="mf-list-item"><strong>{productName(offer.product_id)}</strong><span>{data.publishers.find((entry) => entry.id === offer.publisher_id)?.display_name || offer.publisher_id}</span></div>)}</aside><div className="mf-main"><section className="mf-panel"><h4>Link a product to a publisher</h4><p className="mf-help">Set an available product’s fixed USD price in Catalog. This price is independent of game stakes and buy-ins.</p><form onSubmit={(event) => { event.preventDefault(); void run('offer', async () => { await marketplaceCommerceApi.bindOffer({ productId: offerProduct, publisherId }); setOfferProduct(''); }, 'Offer linked to publisher.'); }}><Field label="Product"><select required value={offerProduct} onChange={(event) => setOfferProduct(event.target.value)}><option value="">Choose an eligible offer</option>{eligibleProducts.map((product) => <option key={product.id} value={product.id}>{product.name} · {marketplacePrice(product)}</option>)}</select></Field><Field label="Approved publisher"><select required value={publisherId} onChange={(event) => selectPublisher(event.target.value)}><option value="">Choose a publisher</option>{data.publishers.filter((entry) => entry.status === 'approved').map((entry) => <option key={entry.id} value={entry.id}>{entry.display_name}</option>)}</select></Field><button className="ma-button ma-button-primary" disabled={Boolean(busy) || !eligibleProducts.length || publisher?.status !== 'approved'}>Link offer</button></form>{!eligibleProducts.length && <p className="mf-help">No eligible products yet. Set prices in Catalog before creating orders.</p>}</section></div></div>}

      {step === 'orders' && <div className="mf-layout"><aside className="mf-side"><h4>Orders</h4>{!data.orders.length ? <p>No reserved orders.</p> : data.orders.map((order) => <button type="button" key={order.id} className={`mf-list-item${order.id === orderId ? ' is-selected' : ''}`} disabled={Boolean(busy)} onClick={() => selectOrder(order)}><strong>{productName(order.product_id)}</strong><span>User #{order.buyer_user_id} · {dollars(order.price_cents)}</span><small>{orderLabels[order.status]}</small></button>)}</aside><div className="mf-main">
        <section className="mf-panel"><h4>Reserve an order</h4><p className="mf-help">Reserve the commission before the organizer pays. The server verifies the offer price and publisher credits.</p><form onSubmit={reserveOrder}><div className="mf-form-grid"><Field label="Buyer user ID"><input type="number" min={1} step={1} required value={buyerId} onChange={(event) => { setBuyerId(event.target.value); setOrderKey(crypto.randomUUID()); }} /></Field><Field label="Product"><select required value={orderProduct} onChange={(event) => { setOrderProduct(event.target.value); setOrderKey(crypto.randomUUID()); }}><option value="">Choose a product</option>{saleProducts.map((product) => <option key={product.id} value={product.id}>{product.name} · {marketplacePrice(product)}</option>)}</select></Field></div>{selectedProduct?.price_cents && <p className="mf-quote">Payment to publisher <strong>{dollars(selectedProduct.price_cents)}</strong> · Reserved credits <strong>{dollars(Math.ceil(selectedProduct.price_cents / 5))}</strong></p>}<button className="ma-button ma-button-primary" disabled={Boolean(busy) || !saleProducts.length}>Reserve commission and order</button></form></section>
        {selectedOrder && <section className="mf-panel"><div className="mf-panel-title"><h4>{productName(selectedOrder.product_id)}</h4><span className="mf-status">{orderLabels[selectedOrder.status]}</span></div><p className="mf-meta">Order <code>{selectedOrder.id}</code><br />Buyer #{selectedOrder.buyer_user_id} · {dollars(selectedOrder.price_cents)} · Commission {dollars(selectedOrder.commission_cents)}<br />Reservation expires {dates(selectedOrder.expires_at)}.</p>
          {(selectedOrder.status === 'awaiting_payment' || selectedOrder.status === 'cancelled' || selectedOrder.status === 'expired') && <>
            <h5>1. NervixPay order</h5><p className="mf-help">Copy the payment quote for this order and merchant. Use the exact token amount from NervixPay.</p>
            <form onSubmit={(event) => { event.preventDefault(); void run('binding', () => marketplaceCommerceApi.bindPayment(selectedOrder.id, proof), 'NervixPay order linked. Confirm only after verifying final payment.'); }}><div className="mf-form-grid">
              <Field label="NervixPay order ID"><input required readOnly={Boolean(selectedOrder.payment_binding)} value={proof.providerOrderId} onChange={(event) => setProof((value) => ({ ...value, providerOrderId: event.target.value }))} /></Field><Field label="Recipient merchant ID"><input required readOnly value={proof.merchantId} /></Field><Field label="Network"><input required readOnly={Boolean(selectedOrder.payment_binding)} value={proof.network} placeholder="Exact value from NervixPay" onChange={(event) => setProof((value) => ({ ...value, network: event.target.value }))} /></Field><Field label="Token"><input required readOnly={Boolean(selectedOrder.payment_binding)} value={proof.token} placeholder="Exact value from NervixPay" onChange={(event) => setProof((value) => ({ ...value, token: event.target.value }))} /></Field>
            </div><Field label="Token amount in base units" hint="Enter a whole number without decimals. This is separate from the USD amount and is never recalculated here."><input required inputMode="numeric" pattern="[1-9][0-9]*" readOnly={Boolean(selectedOrder.payment_binding)} value={proof.amountBaseUnits} onChange={(event) => setProof((value) => ({ ...value, amountBaseUnits: event.target.value }))} /></Field><button className="ma-button ma-button-secondary" disabled={Boolean(busy) || Boolean(selectedOrder.payment_binding) || selectedOrder.status !== 'awaiting_payment'}>{selectedOrder.payment_binding ? 'Linked order' : 'Link order evidence'}</button></form>
            {selectedOrder.payment_binding && <><h5>2. Confirm verified payment</h5><form onSubmit={(event) => { event.preventDefault(); void run('payment', async () => { if (!paymentVerified) throw new Error('Verify payment in NervixPay before confirming.'); await marketplaceCommerceApi.confirmPayment({ ...proofFromOrder(selectedOrder), paymentId, paidAt: new Date(paidAt).toISOString() }); setPaymentId(''); setPaidAt(''); setPaymentVerified(false); }, 'Payment recorded. Check the order status for activation details.'); }}><Field label="Unique payment or transaction ID"><input required value={paymentId} onChange={(event) => { setPaymentId(event.target.value); setPaymentVerified(false); }} /></Field><Field label="Confirmed payment date and time" hint="Enter local time. The form submits it in UTC."><input type="datetime-local" step={1} required value={paidAt} onChange={(event) => { setPaidAt(event.target.value); setPaymentVerified(false); }} /></Field><label className="mf-check"><input type="checkbox" required checked={paymentVerified} onChange={(event) => setPaymentVerified(event.target.checked)} /><span>I verified the final NervixPay payment, recipient, network, token and exact amount. Confirmation records commission and eligible paid access.</span></label><button className="ma-button ma-button-primary" disabled={Boolean(busy)}>Confirm verified payment</button></form></>}
            {selectedOrder.status === 'awaiting_payment' && <details className="mf-secondary"><summary>Release an unpaid reservation</summary><form onSubmit={(event) => { event.preventDefault(); void run('release', async () => { await marketplaceCommerceApi.releaseOrder(selectedOrder.id, releaseReason); setReleaseReason(''); }, 'Unpaid reservation released.'); }}><Field label="Release reason"><input required minLength={3} value={releaseReason} onChange={(event) => setReleaseReason(event.target.value)} /></Field><button className="ma-button ma-button-secondary" disabled={Boolean(busy)}>Release reserved credits</button></form></details>}
          </>}
          {(selectedOrder.status === 'paid' || selectedOrder.status === 'payment_review') && <>{selectedOrder.status === 'paid' && <p className="mf-paid">Payment recorded. The server verifies access for the purchased term. Later changes to the publisher balance do not affect that access.</p>}<details className="mf-secondary"><summary>Record a completed refund</summary><p className="mf-help">Issue and verify the refund through the payment provider. Recording it reverses the commission and revokes access linked to this order.</p><form onSubmit={(event) => { event.preventDefault(); void run('refund', async () => { if (!refundVerified) throw new Error('Confirm proof of refund.'); await marketplaceCommerceApi.refundOrder(selectedOrder.id, refundReference); setRefundReference(''); setRefundVerified(false); }, 'Refund recorded. Commission and order access adjusted.'); }}><Field label="Refund reference"><input required value={refundReference} onChange={(event) => { setRefundReference(event.target.value); setRefundVerified(false); }} /></Field><label className="mf-check"><input type="checkbox" required checked={refundVerified} onChange={(event) => setRefundVerified(event.target.checked)} /><span>I verified the full refund to the buyer.</span></label><button className="ma-button ma-button-secondary" disabled={Boolean(busy)}>Record refund</button></form></details></>}
          {selectedOrder.status === 'payment_review' && <p className="mf-help">Payment needs review. Do not collect another payment or grant manual access to bypass verification. Match the order against the NervixPay receipt.</p>}
        </section>}
      </div></div>}
    </>}
  </fieldset></section>;
}

function CreditPromotions() {
  const { t } = useI18n();
  const [rows,setRows] = useState<CreditPromo[]>([]);
  const [audience,setAudience] = useState<PromoAudience>('both');
  const [amount,setAmount] = useState('3');
  const [limit,setLimit] = useState('1');
  const [expiry,setExpiry] = useState('');
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const code = useRef('');
  const labels = { organizer:'Organizers', creator:'Creators', both:'Organizers and creators' };
  const display = (cents:number) => (cents/100).toLocaleString(appLocale());
  const total = Number(amount.replace(',','.')) * Number(limit);
  async function refresh() {
    try {
      const {promotions} = await organizerBillingApi.promotions();
      setRows(promotions);
      if (code.current && promotions.some(row => row.code === code.current)) {
        code.current = '';
        setMessage('Coupon created. Check the list before creating another.');
      }
    }
    catch { setMessage('Unable to load the list. Reload before creating another code.'); }
  }
  async function create(event:FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (!/^\d{1,7}([.,]\d{1,2})?$/.test(amount.trim())) throw new Error('Enter credits with up to two decimal places.');
      const amountCents = centsFromInput(amount);
      const expiresAt = new Date(expiry).toISOString();
      if (!window.confirm(t('Create a code for {audience} with a maximum budget of {amount} credits?').replace('{audience}', () => String(t(labels[audience]))).replace('{amount}', () => String(display(amountCents * Number(limit)))))) return;
      code.current ||= crypto.randomUUID().replaceAll('-','').toUpperCase();
      await organizerBillingApi.createPromo({code:code.current,audience,amountCents,limit:Number(limit),expiresAt});
      code.current = '';
      setMessage('Coupon created. Copy the code and share it with participants.');
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Creation failed.');
      if (code.current) await refresh();
    }
    finally { setBusy(false); }
  }
  return <details className="mf-panel mf-promotions" onToggle={event=>{ if(event.currentTarget.open) void refresh(); }}>
    <summary>Promotional coupons · OpenPlayers Credits</summary>
    <p className="mf-help">Each account can use each code once. Participants need an active subscription and enter the code in OpenPlayers Credits.</p>
    <form onSubmit={create}>
      <Field label="Who can use this code?"><select value={audience} onChange={e=>setAudience(e.target.value as PromoAudience)}>
        {Object.entries(labels).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select></Field>
      <Field label="Credits per account"><input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} /></Field>
      <Field label="Maximum accounts"><input required type="number" min="1" value={limit} onChange={e=>setLimit(e.target.value)} /></Field>
      <Field label="Expires at local time"><input required type="datetime-local" value={expiry} onChange={e=>setExpiry(e.target.value)} /></Field>
      <strong>Maximum budget · {Number.isFinite(total)&&total>0?display(Math.round(total*100)):'—'} credits</strong>
      <button disabled={busy}>Create coupon</button>
    </form>
    {message && <p role="status">{message}</p>}
    <button type="button" onClick={()=>void refresh()}>Reload list</button>
    {rows.map(row=>{
      const active = !row.stopped_at && Date.parse(row.expires_at)>Date.now() && row.claimed<row.claim_limit;
      return <article key={row.code}>
        <strong>{labels[row.audience]} · {display(row.amount_cents)} credits per account</strong>
        <p>{row.claimed} of {row.claim_limit} redemptions · {display(row.claimed*row.amount_cents)} credits granted</p>
        <p>{row.stopped_at?'Stopped':row.claimed>=row.claim_limit?'Fully redeemed':active?'Active until':'Expired on'} {row.stopped_at || row.claimed>=row.claim_limit ? '' : dates(row.expires_at)}</p>
        <code>{row.code}</code>
        {active && <><button type="button" onClick={async()=>{
          try { await navigator.clipboard.writeText(row.code); setMessage('Code copied.'); }
          catch { setMessage('Select the code and copy it manually.'); }
        }}>Copy code</button>
        <button type="button" disabled={busy} onClick={async()=>{
          if (!window.confirm(t('Stop this code? Credits already granted will stay in recipients’ accounts.'))) return;
          setBusy(true);
          try { await organizerBillingApi.stopPromo(row.code); setMessage('Code stopped.'); await refresh(); }
          catch { setMessage('Check the code status and try again.'); }
          finally { setBusy(false); }
        }}>Stop</button></>}
      </article>;
    })}
  </details>;
}
