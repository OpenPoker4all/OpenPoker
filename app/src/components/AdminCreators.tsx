import { FormEvent, useCallback, useEffect, useState } from 'react';
import { adminOwnerApi, fmtLocalDate, usd } from '../lib/admin-owner-api';
import { marketplaceCommerceApi } from '../lib/marketplace-commerce-api';
import { HealthBadge, HealthCard, MoneyTable, PluginVersionList } from './admin/PartnerHealth';
import { useApp } from '../lib/store';
import { actionFailedToast } from '../lib/adminActionToast';

export function AdminCreators({ onSelectUser }: { onSelectUser?: (userId: number) => void }) {
  const { toast } = useApp();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | 'attention' | 'approved' | 'pending' | 'suspended' | 'rejected' | 'blocked'>('all');
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [tab, setTab] = useState<'overview' | 'offers' | 'ledger' | 'club'>('overview');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [memDays, setMemDays] = useState('30');
  const [memReason, setMemReason] = useState('');
  const [pubForm, setPubForm] = useState({ displayName: '', kind: 'individual' as 'individual' | 'company', nervixpayMerchantId: '', status: 'approved' as 'approved' | 'suspended' | 'rejected' | 'pending', reason: '' });
  const [creditForm, setCreditForm] = useState({ amountUsd: '', reference: '', kind: 'confirmed_topup' as 'confirmed_topup' | 'adjustment', verified: false });
  const [offerReason, setOfferReason] = useState('');
  const [dmText, setDmText] = useState('');

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminOwnerApi.creators(q, status);
      setList(res.creators || []);
      setError('');
      setSelectedId((cur) => {
        if (cur && res.creators?.some((c: any) => c.userId === cur)) return cur;
        return res.creators?.[0]?.userId ?? null;
      });
    } catch (e: any) {
      setError(e?.message || 'Failed to load creators.');
    } finally {
      setLoading(false);
    }
  }, [q, status]);

  const loadDetail = useCallback(async (id: number) => {
    try {
      const d = await adminOwnerApi.creatorDetail(id);
      setDetail(d);
      const p = d.creator?.publisher;
      setPubForm({
        displayName: p?.display_name || '',
        kind: (p?.kind === 'company' ? 'company' : 'individual'),
        nervixpayMerchantId: p?.nervixpay_merchant_id || '',
        status: (p?.status || 'pending'),
        reason: '',
      });
    } catch (e: any) {
      toast({ kind: 'error', title: 'Creator detail', body: e?.message || 'Load failed' });
    }
  }, [toast]);

  useEffect(() => { void loadList(); }, [loadList]);
  useEffect(() => { if (selectedId) void loadDetail(selectedId); else setDetail(null); }, [selectedId, loadDetail]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast({ kind: 'success', title: label });
      await loadList();
      if (selectedId) await loadDetail(selectedId);
    } catch (e: any) {
      toast(actionFailedToast(label, e));
    } finally {
      setBusy(false);
    }
  };

  const readyCount = list.filter((c) => c.diagnostics?.checkoutReady).length;
  const pendingSubs = list.reduce((s, c) => s + Number(c.counts?.pendingSubmissions || 0), 0);
  const grossCents = list.reduce((s, c) => s + Number(c.counts?.grossOrderCents || 0), 0);
  const creator = detail?.creator;
  const pub = creator?.publisher;

  return (
    <section aria-label="Creators support">
      <div className="own-header">
        <div>
          <h2>Creators &amp; Publishers Support</h2>
          <p className="own-sub">Diagnose Creator auto-checkout blockers, manage publisher approvals, repair NervixPay Merchant IDs, and adjust commission credits.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={loading} onClick={() => void loadList()}>Refresh</button>
      </div>

      <div className="own-kpis">
        <div className="own-kpi"><span>Total creators</span><b>{list.length}</b></div>
        <div className="own-kpi"><span>Auto-checkout ready</span><b>{readyCount}</b></div>
        <div className="own-kpi"><span>Pending submissions</span><b>{pendingSubs}</b></div>
        <div className="own-kpi"><span>Marketplace sales</span><b>{usd(grossCents)}</b></div>
      </div>

      <div className="own-toolbar">
        <input className="admin-input" placeholder="Search creator, publisher or merchant ID…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Creator status" className="admin-input" value={status} onChange={(e) => setStatus(e.target.value as any)}>
          <option value="all">All creators</option>
          <option value="attention">Needs help</option>
          <option value="approved">Approved publisher</option>
          <option value="pending">Pending publisher</option>
          <option value="suspended">Suspended publisher</option>
          <option value="rejected">Rejected publisher</option>
          <option value="blocked">Checkout blocked</option>
        </select>
      </div>

      {error && <div className="own-notice err">{error}</div>}

      <div className="own-split">
        <div className="own-list">
          {!list.length && <div className="own-card muted small">{loading ? 'Loading creators…' : 'No matching creators.'}</div>}
          {list.map((c) => (
            <button key={c.userId} type="button" className={`own-item${selectedId === c.userId ? ' is-selected' : ''}`} onClick={() => setSelectedId(c.userId)}>
              <div className="own-item-top">
                <strong>#{c.userId} · {c.publisher?.display_name || c.nick}</strong>
                <HealthBadge health={c.health} />
              </div>
              <div className="own-item-meta">
                <span>@{c.login}</span>
                <span>Publisher: {c.publisher?.status || 'none'}</span>
                <span>Membership: {c.membership.active ? 'active' : 'inactive'}</span>
              </div>
              <div className="own-item-meta">
                {c.publisher?.balance && <span>Credits: {usd(c.publisher.balance.available_cents)}</span>}
                <span>Offers: {c.counts.offers}</span>
                <span>Sales: {c.counts.paidOrders}</span>
                {c.counts.pendingSubmissions > 0 && <span className="own-badge warn">{c.counts.pendingSubmissions} pending PR</span>}
              </div>
            </button>
          ))}
        </div>

        <div className="own-detail">
          {!creator ? (
            <div className="own-card muted small">Select a creator from the list to inspect diagnostics and publisher state.</div>
          ) : (
            <>
              <div className="own-card">
                <div className="between" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <h3 style={{ margin: 0 }}>{pub?.display_name || creator.nick}</h3>
                    <div className="muted small">User #{creator.userId} · @{creator.login} ({creator.nick}) · {creator.email || 'no email'}</div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {onSelectUser && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSelectUser(creator.userId)}>Open Player 360°</button>}
                    <span className={`own-badge ${creator.membership.active ? 'ok' : 'err'}`}>{creator.membership.active ? 'Creator active' : 'Creator inactive'}</span>
                    <span className={`own-badge ${pub?.status === 'approved' ? 'ok' : pub?.status === 'pending' ? 'warn' : 'err'}`}>{pub ? `Publisher: ${pub.status}` : 'No publisher'}</span>
                  </div>
                </div>
                <div className="own-kpis" style={{ marginTop: 12, marginBottom: 0 }}>
                  <div className="own-kpi"><span>Available credits</span><b>{usd(pub?.balance?.available_cents || 0)}</b></div>
                  <div className="own-kpi"><span>Reserved credits</span><b>{usd(pub?.balance?.reserved_cents || 0)}</b></div>
                  <div className="own-kpi"><span>NervixPay device</span><b>{creator.nervixPay?.status || 'unconfigured'}</b></div>
                  <div className="own-kpi"><span>Club net earnings</span><b>{usd(creator.clubEarnings?.netCents || 0)}</b></div>
                </div>
              </div>

              <div className="own-card">
                <h4>NervixPay Auto-Checkout Diagnostics</h4>
                {creator.diagnostics?.checkoutReady ? (
                  <div className="own-diag-list"><li className="own-diag-ok">Ready: This creator passes every check for automated NervixPay Marketplace checkout.</li></div>
                ) : (
                  <ul className="own-diag-list">
                    {(creator.diagnostics?.blockers || []).map((b: string, i: number) => <li key={i} className="own-diag-warn">{b}</li>)}
                  </ul>
                )}
              </div>

              <HealthCard health={creator.health} />

              <div className="own-tabs">
                {([
                  ['overview', 'Membership & Publisher'],
                  ['offers', `Offers & Submissions (${(detail.offers?.length || 0) + (detail.submissions?.length || 0)})`],
                  ['ledger', `Credits & Orders (${detail.orders?.length || 0})`],
                  ['club', `Club Earnings (${detail.clubEarningsEntries?.length || 0})`],
                ] as const).map(([k, lbl]) => (
                  <button key={k} type="button" className={`own-tab${tab === k ? ' is-active' : ''}`} onClick={() => setTab(k)}>{lbl}</button>
                ))}
              </div>

              {tab === 'overview' && (
                <>
                  <div className="own-card">
                    <h4>Creator Membership</h4>
                    <p className="muted small">Expires: {fmtLocalDate(creator.membership.expiresAt)}</p>
                    <div className="own-form-grid">
                      <label className="own-field"><span>Days</span><input type="number" min={1} max={3650} value={memDays} onChange={(e) => setMemDays(e.target.value)} /></label>
                      <label className="own-field"><span>Audit reason (required)</span><input placeholder="Support reason…" value={memReason} onChange={(e) => setMemReason(e.target.value)} /></label>
                    </div>
                    <div className="own-actions">
                      <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void runAction('Creator membership granted', async () => { await adminOwnerApi.creatorMembership(creator.userId, { action: 'grant', days: Number(memDays), reason: memReason }); setMemReason(''); })}>Grant / Set</button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Creator membership extended', async () => { await adminOwnerApi.creatorMembership(creator.userId, { action: 'extend', days: Number(memDays), reason: memReason }); setMemReason(''); })}>Extend +{memDays}d</button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Creator membership suspended', async () => { await adminOwnerApi.creatorMembership(creator.userId, { action: 'suspend', reason: memReason }); setMemReason(''); })}>Suspend</button>
                    </div>
                  </div>

                  {pub && (
                    <div className="own-card">
                      <h4>Publisher Profile &amp; NervixPay Merchant ID Repair</h4>
                      <form onSubmit={(e: FormEvent) => {
                        e.preventDefault();
                        void runAction('Publisher updated', async () => {
                          await adminOwnerApi.creatorPublisherUpdate(creator.userId, pubForm);
                          setPubForm((f) => ({ ...f, reason: '' }));
                        });
                      }}>
                        <div className="own-form-grid">
                          <label className="own-field"><span>Display name</span><input required value={pubForm.displayName} onChange={(e) => setPubForm({ ...pubForm, displayName: e.target.value })} /></label>
                          <label className="own-field"><span>Type</span><select value={pubForm.kind} onChange={(e) => setPubForm({ ...pubForm, kind: e.target.value as any })}><option value="individual">Individual</option><option value="company">Company</option></select></label>
                          <label className="own-field"><span>Status</span><select value={pubForm.status} onChange={(e) => setPubForm({ ...pubForm, status: e.target.value as any })}><option value="approved">Approved</option><option value="pending">Pending</option><option value="suspended">Suspended</option><option value="rejected">Rejected</option></select></label>
                          <label className="own-field"><span>NervixPay Merchant ID</span><input required value={pubForm.nervixpayMerchantId} onChange={(e) => setPubForm({ ...pubForm, nervixpayMerchantId: e.target.value.trim() })} /></label>
                        </div>
                        <label className="own-field" style={{ marginTop: 8 }}><span>Audit reason (required)</span><input required minLength={3} placeholder="Explain publisher update…" value={pubForm.reason} onChange={(e) => setPubForm({ ...pubForm, reason: e.target.value })} /></label>
                        <div className="own-actions">
                          <button type="submit" className="btn btn-red btn-sm" disabled={busy}>Save publisher</button>
                          {creator.nervixPay?.status && creator.nervixPay.status !== 'unconfigured' && creator.nervixPay.status !== 'disabled' && (
                            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('NervixPay disconnected', async () => { await adminOwnerApi.nervixPayDisconnect(creator.userId, pubForm.reason || 'Admin creator connection reset'); })}>Force disconnect NervixPay</button>
                          )}
                        </div>
                      </form>
                    </div>
                  )}

                  <div className="own-card">
                    <h4>Send Direct Support Message</h4>
                    <div className="row" style={{ gap: 8 }}>
                      <input className="admin-input" style={{ flex: 1 }} placeholder={`Direct message to ${creator.nick}…`} value={dmText} onChange={(e) => setDmText(e.target.value)} />
                      <button type="button" className="btn btn-gold btn-sm" disabled={busy || !dmText.trim()} onClick={() => void runAction('Support message sent', async () => { await adminOwnerApi.userMessage(creator.userId, dmText); setDmText(''); })}>Send DM</button>
                    </div>
                  </div>
                </>
              )}

              {tab === 'offers' && (
                <>
                  <div className="own-card" style={{ padding: 0 }}>
                    <div className="between" style={{ padding: '10px 14px' }}>
                      <strong>Linked Offers ({detail.offers?.length || 0})</strong>
                      <input className="admin-input" placeholder="Revoke reason (if revoking)…" value={offerReason} onChange={(e) => setOfferReason(e.target.value)} />
                    </div>
                    <table className="admin-table">
                      <thead><tr><th>Product</th><th>Price</th><th>Availability</th><th>Actions</th></tr></thead>
                      <tbody>
                        {!(detail.offers || []).length && <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 12 }}>No linked offers.</td></tr>}
                        {(detail.offers || []).map((o: any) => (
                          <tr key={o.product_id}>
                            <td>{o.product_name || o.product_id}<div className="muted small">{o.product_id} · {o.product_status}</div></td>
                            <td>{o.price_cents ? usd(o.price_cents) : o.pricing}</td>
                            <td><span className={`own-badge ${o.availability_state === 'active' ? 'ok' : 'warn'}`}>{o.availability_state || 'active'}</span></td>
                            <td><button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Offer revoked', async () => { await adminOwnerApi.creatorOfferRevoke(creator.userId, o.product_id, offerReason || 'Offer revoked by admin'); setOfferReason(''); })}>Revoke offer</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PluginVersionList plugins={detail.plugins} />
                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '10px 14px' }}><strong>Plugin Submissions ({detail.submissions?.length || 0})</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Plugin</th><th>PR</th><th>Status</th><th>Review Reason</th><th>Submitted</th></tr></thead>
                      <tbody>
                        {!(detail.submissions || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 12 }}>No submissions.</td></tr>}
                        {(detail.submissions || []).map((s: any) => (
                          <tr key={s.id}>
                            <td>{s.plugin_id}<div className="muted small">{s.head_sha?.slice(0, 8)}</div></td>
                            <td>#{s.pr_number}</td>
                            <td><span className={`own-badge ${s.status === 'published' ? 'ok' : s.status === 'submitted' ? 'warn' : ''}`}>{s.status}</span></td>
                            <td className="muted small">{s.reason || '—'}</td>
                            <td className="muted small">{fmtLocalDate(s.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {tab === 'ledger' && (
                <>
                  <MoneyTable title="Marketplace earnings by month" rows={detail.money?.sales} inLabel="Creator keeps" outLabel="OpenPlayers' part" />
                  {pub && (
                    <div className="own-card">
                      <h4>Record Commission Credits</h4>
                      <form onSubmit={(e: FormEvent) => {
                        e.preventDefault();
                        if (!creditForm.verified) return;
                        const cents = Math.round(Number(creditForm.amountUsd) * 100);
                        void runAction('Publisher credits recorded', async () => {
                          await marketplaceCommerceApi.creditPublisher(pub.id, { amountCents: cents, reference: creditForm.reference.trim(), kind: creditForm.kind });
                          setCreditForm({ amountUsd: '', reference: '', kind: 'confirmed_topup', verified: false });
                        });
                      }}>
                        <div className="own-form-grid">
                          <label className="own-field"><span>Amount (USD)</span><input required type="number" min={0.01} step={0.01} value={creditForm.amountUsd} onChange={(e) => setCreditForm({ ...creditForm, amountUsd: e.target.value, verified: false })} /></label>
                          <label className="own-field"><span>Kind</span><select value={creditForm.kind} onChange={(e) => setCreditForm({ ...creditForm, kind: e.target.value as any, verified: false })}><option value="confirmed_topup">Confirmed top-up</option><option value="adjustment">Adjustment</option></select></label>
                          <label className="own-field"><span>Unique reference</span><input required value={creditForm.reference} onChange={(e) => setCreditForm({ ...creditForm, reference: e.target.value, verified: false })} /></label>
                        </div>
                        <label className="row muted small" style={{ gap: 6, marginTop: 8 }}>
                          <input type="checkbox" required checked={creditForm.verified} onChange={(e) => setCreditForm({ ...creditForm, verified: e.target.checked })} />
                          <span>I verified payment proof or adjustment reason.</span>
                        </label>
                        <div className="own-actions"><button type="submit" className="btn btn-gold btn-sm" disabled={busy}>Record credits</button></div>
                      </form>
                    </div>
                  )}
                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '10px 14px' }}><strong>Commission Ledger &amp; Recent Orders</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Kind</th><th>Posted</th><th>Reserved</th><th>Reference</th><th>When</th></tr></thead>
                      <tbody>
                        {!(detail.commissionLedger || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 12 }}>No commission ledger entries.</td></tr>}
                        {(detail.commissionLedger || []).map((l: any) => (
                          <tr key={l.id}>
                            <td>{l.kind}</td>
                            <td>{usd(l.posted_delta_cents)}</td>
                            <td>{usd(l.reserved_delta_cents)}</td>
                            <td className="muted small">{l.reference}</td>
                            <td className="muted small">{fmtLocalDate(l.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {tab === 'club' && <MoneyTable title="Club earnings by month" rows={detail.money?.clubs} inLabel="Creator keeps" outLabel="OpenPlayers' part" />}
              {tab === 'club' && (
                <div className="own-card" style={{ padding: 0 }}>
                  <div style={{ padding: '10px 14px' }}><strong>Club Entry Creator Earnings</strong></div>
                  <table className="admin-table">
                    <thead><tr><th>Order</th><th>Club Organizer</th><th>Gross (20%)</th><th>Platform Fee (4%)</th><th>Net (16%)</th><th>When</th></tr></thead>
                    <tbody>
                      {!(detail.clubEarningsEntries || []).length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 12 }}>No club entry creator earnings yet.</td></tr>}
                      {(detail.clubEarningsEntries || []).map((e: any) => (
                        <tr key={e.order_id}>
                          <td className="muted small">{e.order_id}</td>
                          <td>#{e.organizer_id} · {e.organizer_nick || 'Organizer'}</td>
                          <td>{usd(e.gross_cents)}</td>
                          <td>{usd(e.platform_commission_cents)}</td>
                          <td className="gold">{usd(e.net_cents)}</td>
                          <td className="muted small">{fmtLocalDate(e.created_at)}{e.refunded_at && ' · Refunded'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
