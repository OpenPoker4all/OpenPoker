import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { adminOwnerApi, fmtLocalDate, NervixPayOverview, NervixPayRuntimeConfig, usd } from '../lib/admin-owner-api';
import { useApp } from '../lib/store';
import { actionFailedToast, reconcileFailure } from '../lib/adminActionToast';
import { NervixPayConnection } from './NervixPayConnection';
import { AdminClubRefund } from './AdminClubRefund';
import { AdminClubPaymentReviews } from './AdminClubPaymentReviews';
import { AdminUnmatchedPayments } from './AdminUnmatchedPayments';

export function AdminNervixPay({ onOpenMarketplace }: { onOpenMarketplace?: () => void }) {
  const { toast } = useApp();
  const [data, setData] = useState<NervixPayOverview | null>(null);
  const [cfg, setCfg] = useState<NervixPayRuntimeConfig | null>(null);
  const [tab, setTab] = useState<'config' | 'connections' | 'orders' | 'webhooks'>('config');
  const [orderFilter, setOrderFilter] = useState<'all' | 'review' | 'pending' | 'settled'>('all');
  const [busy, setBusy] = useState(false);
  const [healthResult, setHealthResult] = useState<any | null>(null);
  const [clubSearch, setClubSearch] = useState('');
  const [loadedSearch, setLoadedSearch] = useState<string | null>(null);
  const [searchError, setSearchError] = useState('');
  const latest = useRef(0);
  const [disconnectReason, setDisconnectReason] = useState('');
  const [clubResolve, setClubResolve] = useState<Record<string, { resolution: 'mark_refunded' | 'approve_membership'; reference: string; reason: string }>>({});

  const load = useCallback(async (query = '') => {
    const turn = ++latest.current;
    setLoadedSearch(null);
    setSearchError('');
    try {
      const ov = await adminOwnerApi.nervixPayOverview(query);
      if (turn !== latest.current) return;
      setLoadedSearch(query);
      setData(ov);
      setCfg(ov.runtimeConfig);
    } catch (e: any) {
      if (turn !== latest.current) return;
      setSearchError(e?.message || 'Could not load orders');
      toast({ kind: 'error', title: 'NervixPay', body: e?.message || 'Failed to load NervixPay overview' });
    }
  }, [toast]);

  useEffect(() => { void load(); }, [load]);

  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast({ kind: 'success', title: label });
      await load(clubSearch.trim());
    } catch (e: any) {
      toast(actionFailedToast(label, e));
    } finally {
      setBusy(false);
    }
  };

  const saveConfig = (e: FormEvent) => {
    e.preventDefault();
    if (!cfg) return;
    void run('NervixPay settings saved', async () => {
      const res = await adminOwnerApi.nervixPaySaveSettings(cfg);
      setCfg(res.runtimeConfig);
    });
  };

  const testHealth = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await adminOwnerApi.nervixPayHealth();
      setHealthResult(res);
      toast({ kind: 'success', title: 'Health probe complete', body: `Checked in ${res.latencyMs}ms` });
    } catch (e: any) {
      toast({ kind: 'error', title: 'Health probe failed', body: e?.message || 'Error' });
    } finally {
      setBusy(false);
    }
  };

  const reconcileNow = async () => {
    await run('Payment reconciliation completed', async () => {
      const res = await adminOwnerApi.nervixPayReconcile();
      const failure = reconcileFailure(res);
      if (failure) throw new Error(failure);
      toast({
        kind: 'success',
        title: 'Reconciliation summary',
        body: `Creator orders settled: ${res.creatorSettled} · Club orders settled: ${res.clubSettled}`,
      });
    });
  };

  const webhookUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/api/webhooks/nervixpay/marketplace`
    : '/api/webhooks/nervixpay/marketplace';

  const mktOrders = (data?.marketplaceOrders || []).filter((o) => {
    if (orderFilter === 'review') return o.status === 'payment_review';
    if (orderFilter === 'pending') return o.status === 'awaiting_payment';
    if (orderFilter === 'settled') return o.status === 'paid';
    return true;
  });

  const clubOrders = (loadedSearch === clubSearch.trim() ? data?.clubEntryOrders || [] : []).filter((o) => {
    if (orderFilter === 'review') return o.effective_status === 'refund_required';
    if (orderFilter === 'pending') return o.effective_status === 'pending';
    if (orderFilter === 'settled') return o.effective_status === 'settled';
    return true;
  });

  return (
    <section aria-label="NervixPay merchant operations">
      <div className="own-header">
        <div>
          <h2>NervixPay Merchant &amp; Marketplace</h2>
          <p className="own-sub">Configure automated Marketplace checkout, link your owner NervixPay merchant, inspect connected creators/organizers, and reconcile payments.</p>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void testHealth()}>Test connection</button>
          <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void reconcileNow()}>Reconcile payments now</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void load(clubSearch.trim())}>Refresh</button>
        </div>
      </div>

      {data && (
        <div className="own-kpis">
          <div className="own-kpi">
            <span>Auto-checkout</span>
            <b>{data.runtimeConfig.marketplace_auto_checkout ? 'Enabled' : 'Manual review'}</b>
          </div>
          <div className="own-kpi">
            <span>Encryption key</span>
            <b>{data.secretsStatus.connectionKeyConfigured ? 'Configured' : 'Missing'}</b>
          </div>
          <div className="own-kpi">
            <span>Webhook secret</span>
            <b>{data.secretsStatus.webhookSecretConfigured ? 'Configured' : 'Missing'}</b>
          </div>
          <div className="own-kpi">
            <span>Club merchant token</span>
            <b>{data.secretsStatus.clubTokenConfigured ? 'Configured' : 'Missing'}</b>
          </div>
          <div className="own-kpi">
            <span>Review queue</span>
            <b>{data.orderCounts.marketplacePaymentReview + data.orderCounts.clubRefundRequired + data.orderCounts.clubPaymentReview}</b>
          </div>
        </div>
      )}

      {healthResult && (
        <div className={`own-notice ${healthResult.clubProviderReady || healthResult.adminConnection?.status === 'verified' ? 'ok' : 'err'}`}>
          <strong>Health Probe ({fmtLocalDate(healthResult.checkedAt)}, {healthResult.latencyMs}ms):</strong>{' '}
          Club Provider {healthResult.clubProviderReady ? 'Ready' : `Not ready (${healthResult.clubProviderError || 'unconfigured'})`} ·{' '}
          Owner Device Connection: {healthResult.adminConnection?.status || 'unconfigured'}
        </div>
      )}

      <div className="own-tabs">
        {([
          ['config', 'Merchant & Settings'],
          ['connections', `Connected Accounts (${data?.connections?.length || 0})`],
          ['orders', `Orders & Reviews (${(data?.marketplaceOrders?.length || 0) + (data?.clubEntryOrders?.length || 0)})`],
          ['webhooks', `Webhooks & Audit (${(data?.webhookReceipts?.length || 0) + (data?.commerceEvents?.length || 0)})`],
        ] as const).map(([k, lbl]) => (
          <button key={k} type="button" className={`own-tab${tab === k ? ' is-active' : ''}`} onClick={() => setTab(k)}>{lbl}</button>
        ))}
      </div>

      {tab === 'config' && cfg && (
        <>
          <div className="own-card">
            <h4>Runtime Marketplace &amp; NervixPay Settings</h4>
            <p className="muted small">These non-secret settings override environment defaults in real time. Secret tokens stay strictly in server environment variables.</p>
            <form onSubmit={saveConfig}>
              <label className="row" style={{ gap: 8, marginBottom: 12 }}>
                <input type="checkbox" checked={cfg.marketplace_auto_checkout} onChange={(e) => setCfg({ ...cfg, marketplace_auto_checkout: e.target.checked })} />
                <span><strong>Enable automated NervixPay Marketplace checkout</strong> (allows eligible verified Creators to sell plugins directly)</span>
              </label>

              <div className="own-form-grid">
                <label className="own-field">
                  <span>Platform Marketplace Merchant ID (UUID)</span>
                  <input value={cfg.nervixpay_marketplace_merchant_id} placeholder="00000000-0000-4000-8000-000000000000" onChange={(e) => setCfg({ ...cfg, nervixpay_marketplace_merchant_id: e.target.value })} />
                </label>
                <label className="own-field">
                  <span>Receipt Reconciliation Merchant ID (UUID)</span>
                  <input value={cfg.nervixpay_receipt_merchant} placeholder="Optional creator receipt merchant" onChange={(e) => setCfg({ ...cfg, nervixpay_receipt_merchant: e.target.value })} />
                </label>
                <label className="own-field">
                  <span>Default settlement network</span>
                  <select value={cfg.nervixpay_default_network} onChange={(e) => setCfg({ ...cfg, nervixpay_default_network: e.target.value as any })}>
                    <option value="polygon">Polygon</option>
                    <option value="bnb">BNB Chain</option>
                    <option value="base">Base</option>
                    <option value="arbitrum">Arbitrum</option>
                  </select>
                </label>
                <label className="own-field">
                  <span>Default token</span>
                  <select value={cfg.nervixpay_default_token} onChange={(e) => setCfg({ ...cfg, nervixpay_default_token: e.target.value as any })}>
                    <option value="USDC">USDC</option>
                    <option value="USDT">USDT</option>
                  </select>
                </label>
              </div>

              <hr style={{ margin: '14px 0', borderColor: '#262830' }} />

              <label className="row" style={{ gap: 8, marginBottom: 10 }}>
                <input type="checkbox" checked={cfg.nervixpay_manual_funding_enabled} onChange={(e) => setCfg({ ...cfg, nervixpay_manual_funding_enabled: e.target.checked })} />
                <span><strong>Enable $9 / $10 Manual Service Credit Funding Links</strong> (shown to Organizers in OpenPlayers Credits)</span>
              </label>
              <div className="own-form-grid">
                <label className="own-field">
                  <span>Funding merchant display name</span>
                  <input value={cfg.nervixpay_funding_merchant} placeholder="OpenPlayers Operator" onChange={(e) => setCfg({ ...cfg, nervixpay_funding_merchant: e.target.value })} />
                </label>
                <label className="own-field">
                  <span>Settlement account display</span>
                  <input value={cfg.nervixpay_funding_account} placeholder="Treasury wallet / account" onChange={(e) => setCfg({ ...cfg, nervixpay_funding_account: e.target.value })} />
                </label>
                <label className="own-field">
                  <span>$9 Organizer link ID (UUID)</span>
                  <input value={cfg.nervixpay_funding_link_900} placeholder="NervixPay payment link UUID" onChange={(e) => setCfg({ ...cfg, nervixpay_funding_link_900: e.target.value })} />
                </label>
                <label className="own-field">
                  <span>$10 Service credit link ID (UUID)</span>
                  <input value={cfg.nervixpay_funding_link_1000} placeholder="NervixPay payment link UUID" onChange={(e) => setCfg({ ...cfg, nervixpay_funding_link_1000: e.target.value })} />
                </label>
              </div>

              <div className="own-actions">
                <button type="submit" className="btn btn-red btn-sm" disabled={busy}>Save NervixPay settings</button>
                {onOpenMarketplace && <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenMarketplace}>Open Marketplace Sales Console →</button>}
              </div>
            </form>
          </div>

          <div className="own-card" style={{ overflowWrap: 'anywhere' }}>
            <h4>Webhook Endpoint &amp; Server Secrets Status</h4>
            <p className="muted small">Configure this webhook URL inside your NervixPay Merchant Dashboard:</p>
            <div className="row" style={{ gap: 8, marginBottom: 10 }}>
              <code style={{ padding: '6px 10px', background: '#0b0c0f', borderRadius: 6, flex: 1, minWidth: 0, whiteSpace: 'normal' }}>{webhookUrl}</code>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard?.writeText(webhookUrl); toast({ kind: 'success', title: 'Webhook URL copied' }); }}>Copy URL</button>
            </div>
            {data && (
              <div className="muted small">
                NERVIXPAY_CONNECTION_KEY: <strong>{data.secretsStatus.connectionKeyConfigured ? 'Set' : 'Not set'}</strong> ·{' '}
                OPENPLAYERS_MARKETPLACE_WEBHOOK_SECRET: <strong>{data.secretsStatus.webhookSecretConfigured ? 'Set' : 'Not set'}</strong> ·{' '}
                Merchant webhook secrets: <strong>{data.secretsStatus.merchantSecretsCount}</strong> ·{' '}
                Club entry publisher: <strong>{data.secretsStatus.clubEntryPublisherId || 'None'}</strong>
              </div>
            )}
          </div>

          <div className="own-card">
            <h4>Owner NervixPay Device Connection</h4>
            <NervixPayConnection />
          </div>
        </>
      )}

      {tab === 'connections' && (
        <div className="own-card" style={{ padding: 0 }}>
          <div className="between" style={{ padding: '10px 14px' }}>
            <strong>All Connected NervixPay Accounts</strong>
            <input className="admin-input" placeholder="Disconnect reason (required to disconnect)…" value={disconnectReason} onChange={(e) => setDisconnectReason(e.target.value)} />
          </div>
          <table className="admin-table">
            <thead><tr><th>User</th><th>Roles</th><th>Publisher</th><th>Merchant ID</th><th>Mode</th><th>Status</th><th>Expires / Error</th><th>Actions</th></tr></thead>
            <tbody>
              {!(data?.connections || []).length && <tr><td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 14 }}>No NervixPay user connections yet.</td></tr>}
              {(data?.connections || []).map((c: any) => (
                <tr key={c.user_id}>
                  <td>#{c.user_id} · {c.nick || c.login}</td>
                  <td>{(c.roles || []).join(', ') || 'player'}</td>
                  <td>{c.publisher_name ? `${c.publisher_name} (${c.publisher_status})` : '—'}</td>
                  <td className="muted small">{c.merchant_id || '—'}</td>
                  <td>{c.mode || '—'}</td>
                  <td><span className={`own-badge ${c.status === 'verified' ? 'ok' : ['pending', 'starting', 'verifying'].includes(c.status) ? 'warn' : 'err'}`}>{c.status}</span></td>
                  <td className="muted small">{c.last_error || (c.credential_expires_at ? fmtLocalDate(c.credential_expires_at) : '—')}{c.pending_revocations > 0 ? ` · ${c.pending_revocations} pending revoke` : ''}</td>
                  <td>
                    {c.status !== 'disabled' && (
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Connection disconnected', async () => { await adminOwnerApi.nervixPayDisconnect(c.user_id, disconnectReason || 'Disconnected by Super Admin'); setDisconnectReason(''); })}>Disconnect</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'orders' && (
        <>
          <div className="own-toolbar">
            <select className="admin-input" value={orderFilter} onChange={(e) => setOrderFilter(e.target.value as any)}>
              <option value="all">All orders</option>
              <option value="review">Needs review ({(data?.orderCounts.marketplacePaymentReview || 0) + (data?.orderCounts.clubRefundRequired || 0) + (data?.orderCounts.clubPaymentReview || 0)})</option>
              <option value="pending">Awaiting payment</option>
              <option value="settled">Settled / Paid</option>
            </select>
            <form className="own-actions" style={{ marginTop: 0 }} onSubmit={(e) => { e.preventDefault(); void load(clubSearch.trim()); }}>
              <input className="admin-input" aria-label="Find a club entry order" placeholder="Player, order or transaction" value={clubSearch} onChange={e => setClubSearch(e.target.value)} />
              <button type="submit" className="btn btn-ghost btn-sm" disabled={busy}>Find club order</button>
            </form>
            {onOpenMarketplace && <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenMarketplace}>Manage Marketplace Orders →</button>}
          </div>

          {searchError && <p role="alert">{searchError}</p>}
          <AdminClubPaymentReviews reviews={data?.clubPaymentReviews || []} busy={busy} run={run} />
          <AdminUnmatchedPayments payments={data?.unmatchedMarketplacePayments || []} />

          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Club Entry Orders ({clubOrders.length})</strong></div>
            <table className="admin-table">
              <thead><tr><th>Order</th><th>Buyer → Club</th><th>Fee</th><th>Status</th><th>Tx / Payment</th><th>Resolution</th></tr></thead>
              <tbody>
                {!clubOrders.length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 12 }}>{loadedSearch === clubSearch.trim() ? 'No club entry orders match.' : 'Find a club order to see results.'}</td></tr>}
                {clubOrders.map((o: any) => {
                  const form = clubResolve[o.id] || { resolution: 'approve_membership', reference: o.transaction_id || '', reason: '' };
                  return (
                    <tr key={o.id}>
                      <td className="muted small">{o.id.slice(0, 8)}<div className="muted small">{fmtLocalDate(o.created_at)}</div></td>
                      <td>#{o.user_id} {o.buyer_nick} → #{o.organizer_id} {o.club_name || o.organizer_nick}</td>
                      <td>{usd(o.fee_cents)}</td>
                      <td><span className={`own-badge ${o.effective_status === 'settled' ? 'ok' : o.effective_status === 'refund_required' ? 'err' : 'warn'}`}>{o.effective_status}</span></td>
                      <td className="muted small">{o.network ? `${o.network}/${o.token} · ${o.transaction_id?.slice(0, 12)}` : 'No receipt'}</td>
                      <td>
                        {o.refunded_at ? (
                          <span className="muted small">Refunded {usd(o.refund_cents)} on {fmtLocalDate(o.refunded_at)} ({o.refund_ref}){o.refund_fee_credit_spent_cents > 0 && `. ${usd(o.refund_fee_credit_spent_cents)} of fee credit was already used.`}{o.refund_overpaid_cents > 0 && `. ${usd(o.refund_overpaid_cents)} more than was due: the player used a coupon first.`}{o.refund_bonus_chips_kept > 0 && `. The organizer kept ${o.refund_bonus_chips_kept} bonus chips.`}{!o.refund_membership_removed && '. Club access was not changed.'}</span>
                        ) : o.admin_resolution && !o.refundable ? (
                          <span className="muted small">{o.admin_resolution} ({o.admin_resolution_ref})</span>
                        ) : o.effective_status === 'refund_required' ? (
                          <div className="own-actions" style={{ marginTop: 0 }}>
                            <select className="admin-input" value={form.resolution} onChange={(e) => setClubResolve({ ...clubResolve, [o.id]: { ...form, resolution: e.target.value as any } })}>
                              <option value="approve_membership">Approve membership</option>
                              <option value="mark_refunded">Mark externally refunded</option>
                            </select>
                            <input className="admin-input" placeholder="Tx / refund ref" value={form.reference} onChange={(e) => setClubResolve({ ...clubResolve, [o.id]: { ...form, reference: e.target.value } })} />
                            <input className="admin-input" placeholder="Reason" value={form.reason} onChange={(e) => setClubResolve({ ...clubResolve, [o.id]: { ...form, reason: e.target.value } })} />
                            <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void run('Club order resolved', async () => { await adminOwnerApi.nervixPayResolveClubOrder(o.id, form); })}>Resolve</button>
                          </div>
                        ) : o.refundable ? <AdminClubRefund order={o} busy={busy} run={run} /> : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Marketplace Plugin Orders ({mktOrders.length})</strong></div>
            <table className="admin-table">
              <thead><tr><th>Order</th><th>Buyer</th><th>Product</th><th>Publisher</th><th>Amount / Fee</th><th>Status</th><th>Binding</th></tr></thead>
              <tbody>
                {!mktOrders.length && <tr><td colSpan={7} className="muted" style={{ textAlign: 'center', padding: 12 }}>No marketplace orders match.</td></tr>}
                {mktOrders.map((o: any) => (
                  <tr key={o.id}>
                    <td className="muted small">{o.id.slice(0, 8)}<div className="muted small">{fmtLocalDate(o.created_at)}</div></td>
                    <td>#{o.buyer_user_id} {o.buyer_nick || o.buyer_login}</td>
                    <td>{o.product_name || o.product_id}</td>
                    <td>{o.publisher_name || o.publisher_id}</td>
                    <td>{usd(o.price_cents)} <span className="muted small">(20%: {usd(o.commission_cents)})</span></td>
                    <td><span className={`own-badge ${o.status === 'paid' ? 'ok' : o.status === 'payment_review' ? 'err' : 'warn'}`}>{o.status}</span></td>
                    <td className="muted small">{o.payment_binding ? `${o.payment_binding.network}/${o.payment_binding.token} · ${o.payment_binding.provider_order_id.slice(0, 8)}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'webhooks' && (
        <div className="grid g2">
          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Webhook Receipts</strong></div>
            <table className="admin-table">
              <thead><tr><th>Event ID</th><th>Type</th><th>Processed</th></tr></thead>
              <tbody>
                {!(data?.webhookReceipts || []).length && <tr><td colSpan={3} className="muted" style={{ textAlign: 'center', padding: 12 }}>No webhook receipts recorded.</td></tr>}
                {(data?.webhookReceipts || []).map((w: any) => (
                  <tr key={w.event_id}><td className="muted small">{w.event_id}</td><td>{w.event_type}</td><td className="muted small">{fmtLocalDate(w.processed_at)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="own-card" style={{ padding: 0 }}>
            <div style={{ padding: '10px 14px' }}><strong>Commerce Events</strong></div>
            <table className="admin-table">
              <thead><tr><th>Actor</th><th>Action</th><th>Detail</th><th>When</th></tr></thead>
              <tbody>
                {!(data?.commerceEvents || []).length && <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 12 }}>No commerce events recorded.</td></tr>}
                {(data?.commerceEvents || []).map((ev: any) => (
                  <tr key={ev.id}><td>{ev.actor}</td><td>{ev.action}</td><td className="muted small" style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{ev.detail}</td><td className="muted small">{fmtLocalDate(ev.created_at)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
