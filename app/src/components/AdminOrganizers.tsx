import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { adminOwnerApi, fmtLocalDate, usd } from '../lib/admin-owner-api';
import { appLocale } from '../lib/appLocale';
import { organizerBillingApi } from '../lib/organizer-billing-api';
import { useApp } from '../lib/store';
import { actionFailedToast } from '../lib/adminActionToast';
import { playMoney } from '../lib/tournamentMoney';
import { HealthBadge, HealthCard, MoneyTable } from './admin/PartnerHealth';

export function AdminOrganizers({ onSelectUser }: { onSelectUser?: (userId: number) => void }) {
  const { toast } = useApp();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | 'attention' | 'active' | 'expired'>('all');
  const [list, setList] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<any | null>(null);
  const [tab, setTab] = useState<'overview' | 'members' | 'chips' | 'resources'>('overview');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Action forms
  const [memDays, setMemDays] = useState('30');
  const [memReason, setMemReason] = useState('');
  const [clubForm, setClubForm] = useState({ name: '', description: '', entryFeeUsd: '0', chipUnit: 'PTS', chipUnitNote: '', slug: '', reason: '' });
  const [creditForm, setCreditForm] = useState({ amountUsd: '', reference: '', transactionId: '', verified: false });
  const [dmText, setDmText] = useState('');
  const [crownForm, setCrownForm] = useState({ firstSunday: '', reason: '' });
  const [memberReason, setMemberReason] = useState('');
  const [chipResolveReason, setChipResolveReason] = useState('');

  const [revision, setRevision] = useState(0);
  const [detailError, setDetailError] = useState('');
  const listTurn = useRef(0);
  const detailTurn = useRef(0);
  const loadList = useCallback(async () => {
    const turn = ++listTurn.current;
    setLoading(true);
    try {
      const res = await adminOwnerApi.organizers(q, status);
      if (turn !== listTurn.current) return;
      setList(res.organizers || []);
      setError('');
      setSelectedId((cur) => {
        if (cur && res.organizers?.some((o: any) => o.userId === cur)) return cur;
        return res.organizers?.[0]?.userId ?? null;
      });
    } catch (e: any) {
      if (turn === listTurn.current) setError(e?.message || 'Failed to load organizers.');
    } finally {
      if (turn === listTurn.current) setLoading(false);
    }
  }, [q, status]);

  const loadDetail = useCallback(async (id: number) => {
    const turn = ++detailTurn.current;
    setDetail(null);
    setDetailError('');
    try {
      const d = await adminOwnerApi.organizerDetail(id);
      if (turn !== detailTurn.current) return;
      setDetail(d);
      const o = d.organizer;
      setClubForm({
        name: o.club.name || '',
        description: o.club.description || '',
        entryFeeUsd: String((o.club.entryFeeCents || 0) / 100),
        chipUnit: o.club.chipUnit || 'PTS',
        chipUnitNote: o.club.chipUnitNote || '',
        slug: o.club.slug || '',
        reason: '',
      });
      setCrownForm({ firstSunday: o.sundayCrown?.firstSunday || '', reason: '' });
    } catch (e: any) {
      if (turn === detailTurn.current) setDetailError(e?.message || 'Load failed');
    }
  }, []);

  useEffect(() => { void loadList(); }, [loadList, revision]);
  useEffect(() => { if (selectedId) void loadDetail(selectedId); else setDetail(null); }, [selectedId, loadDetail, revision]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast({ kind: 'success', title: label });
      setRevision(value => value + 1);
    } catch (e: any) {
      toast(actionFailedToast(label, e));
    } finally {
      setBusy(false);
    }
  };

  const activeCount = list.filter((o) => o.membership.active).length;
  const pendingMembersTotal = list.reduce((s, o) => s + Number(o.counts?.pending || 0), 0);
  const chipDisputesTotal = list.reduce((s, o) => s + Number(o.counts?.openBuybacks || 0) + Number(o.counts?.openFunding || 0) + Number(o.counts?.openSessionCredits || 0), 0);
  const org = detail?.organizer?.userId === selectedId ? detail.organizer : null;

  return (
    <section aria-label="Organizers support">
      <div className="own-header">
        <div>
          <h2>Organizers &amp; Clubs Support</h2>
          <p className="own-sub">Inspect every club owner, rescue memberships, fix subdomains, resolve Cash Chip issues and manage Sunday Crown.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" disabled={loading} onClick={() => setRevision(value => value + 1)}>Refresh</button>
      </div>

      <div className="own-kpis">
        <div className="own-kpi"><span>Total organizers</span><b>{list.length}</b></div>
        <div className="own-kpi"><span>Active memberships</span><b>{activeCount}</b></div>
        <div className="own-kpi"><span>Pending club requests</span><b>{pendingMembersTotal}</b></div>
        <div className="own-kpi"><span>Open chip / funding items</span><b>{chipDisputesTotal}</b></div>
      </div>

      <div className="own-toolbar">
        <input className="admin-input" placeholder="Search organizer, club name or slug…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Membership status" className="admin-input" value={status} onChange={(e) => setStatus(e.target.value as any)}>
          <option value="all">All organizers</option>
          <option value="attention">Needs help</option>
          <option value="active">Active membership</option>
          <option value="expired">Expired / inactive</option>
        </select>
      </div>

      {error && <div className="own-notice err">{error}</div>}

      <div className="own-split">
        <div className="own-list">
          {!list.length && <div className="own-card muted small">{loading ? 'Loading organizers…' : 'No matching organizers.'}</div>}
          {list.map((o) => (
            <button key={o.userId} type="button" className={`own-item${selectedId === o.userId ? ' is-selected' : ''}`} onClick={() => setSelectedId(o.userId)}>
              <div className="own-item-top">
                <strong>#{o.userId} · {o.club.name}</strong>
                <HealthBadge health={o.health} />
              </div>
              <div className="own-item-meta">
                <span>@{o.login} ({o.nick})</span>
                {o.club.slug && <span>{o.club.slug}.openplayers.live</span>}
              </div>
              <div className="own-item-meta">
                <span>Balance: {usd(o.billing.balanceCents)}</span>
                <span>Fee credits: {usd(o.billing.feeCreditCents)}</span>
                <span>Members: {o.counts.approved}</span>
                {o.counts.attention > 0 && <span className="own-badge warn">{o.counts.attention} needs attention</span>}
              </div>
            </button>
          ))}
        </div>

        <div className="own-detail">
          {!org ? (
            <div className="own-card muted small">{!selectedId ? 'Select an organizer from the list to inspect and manage their club.' : detailError ? <span role="alert">{detailError} <button type="button" onClick={() => void loadDetail(selectedId)}>Retry</button></span> : 'Loading organizer…'}</div>
          ) : (
            <>
              <div className="own-card">
                <div className="between" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <h3 style={{ margin: 0 }}>{org.club.name}</h3>
                    <div className="muted small">
                      Owner #{org.userId} · @{org.login} ({org.nick}) · {org.email || 'no email'}
                      {org.club.slug ? <> · <a href={org.club.previewPath} target="_blank" rel="noreferrer">{org.club.slug}.openplayers.live ↗</a></> : null}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {onSelectUser && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSelectUser(org.userId)}>Open Player 360°</button>}
                    <span className={`own-badge ${org.membership.active ? 'ok' : 'err'}`}>
                      {org.membership.active ? `Active until ${fmtLocalDate(org.membership.expiresAt)}` : 'Membership inactive'}
                    </span>
                    {org.membership.autoRenew && <span className="own-badge warn">Auto-renew ON</span>}
                    {org.banned && <span className="own-badge err">Banned</span>}
                  </div>
                </div>
                <div className="own-kpis" style={{ marginTop: 12, marginBottom: 0 }}>
                  <div className="own-kpi"><span>Service credits</span><b>{usd(org.billing.balanceCents)}</b></div>
                  <div className="own-kpi"><span>Fee credits</span><b>{usd(org.billing.feeCreditCents)}</b></div>
                  <div className="own-kpi"><span>Cash Chips circulating</span><b>{(org.chipSupply?.circulating || 0).toLocaleString(appLocale())} {org.club.chipUnit}</b></div>
                  <div className="own-kpi"><span>NervixPay</span><b>{org.nervixPay?.status || 'unconfigured'}</b></div>
                </div>
              </div>

              <HealthCard health={org.health} />

              <div className="own-tabs">
                {([
                  ['overview', 'Overview & Rescue'],
                  ['members', `Members (${detail.members?.length || 0})`],
                  ['chips', `Cash Chips (${(detail.buybacks?.length || 0) + (detail.fundingRequests?.length || 0) + (detail.sessionCredits?.length || 0)})`],
                  ['resources', `Tables, Events & Ledger (${(detail.tables?.length || 0) + (detail.tournaments?.length || 0)})`],
                ] as const).map(([k, lbl]) => (
                  <button key={k} type="button" className={`own-tab${tab === k ? ' is-active' : ''}`} onClick={() => setTab(k)}>{lbl}</button>
                ))}
              </div>

              {tab === 'overview' && (
                <>
                  <div className="own-card">
                    <h4>Membership &amp; Auto-Renew Rescue</h4>
                    <div className="own-form-grid">
                      <label className="own-field"><span>Duration (days)</span><input type="number" min={1} max={3650} value={memDays} onChange={(e) => setMemDays(e.target.value)} /></label>
                      <label className="own-field"><span>Audit reason (required)</span><input placeholder="Support reason…" value={memReason} onChange={(e) => setMemReason(e.target.value)} /></label>
                    </div>
                    <div className="own-actions">
                      <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void runAction('Membership granted', async () => { await adminOwnerApi.organizerMembership(org.userId, { action: 'grant', days: Number(memDays), reason: memReason }); setMemReason(''); })}>Grant / Set Days</button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Membership extended', async () => { await adminOwnerApi.organizerMembership(org.userId, { action: 'extend', days: Number(memDays), reason: memReason }); setMemReason(''); })}>Extend +{memDays}d</button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !org.membership.autoRenew} onClick={() => void runAction('Auto-renew disabled', async () => { await adminOwnerApi.organizerMembership(org.userId, { action: 'disable_autorenew', reason: memReason }); setMemReason(''); })}>Disable auto-renew</button>
                      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Membership suspended', async () => { await adminOwnerApi.organizerMembership(org.userId, { action: 'suspend', reason: memReason }); setMemReason(''); })}>Suspend membership</button>
                    </div>
                  </div>

                  <div className="own-card">
                    <h4>Club Profile, Subdomain &amp; Chip Unit Rescue</h4>
                    <form onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      const feeCents = Math.round(Number(clubForm.entryFeeUsd || 0) * 100);
                      void runAction('Club profile updated', async () => {
                        await adminOwnerApi.organizerClubUpdate(org.userId, {
                          name: clubForm.name,
                          description: clubForm.description,
                          entryFeeCents: feeCents,
                          chipUnit: clubForm.chipUnit,
                          chipUnitNote: clubForm.chipUnitNote,
                          slug: clubForm.slug,
                          reason: clubForm.reason,
                        });
                      });
                    }}>
                      <div className="own-form-grid">
                        <label className="own-field"><span>Club name</span><input required value={clubForm.name} onChange={(e) => setClubForm({ ...clubForm, name: e.target.value })} /></label>
                        <label className="own-field"><span>Subdomain slug (.openplayers.live)</span><input value={clubForm.slug} onChange={(e) => setClubForm({ ...clubForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} placeholder="my-club" /></label>
                        <label className="own-field"><span>Entry fee (USD, $0.25 steps; charged only with GGPOKER_PAID_CLUB_ENTRY on)</span><input type="number" min={0} max={1000} step={0.25} value={clubForm.entryFeeUsd} onChange={(e) => setClubForm({ ...clubForm, entryFeeUsd: e.target.value })} /></label>
                        <label className="own-field"><span>Chip unit</span><input value={clubForm.chipUnit} onChange={(e) => setClubForm({ ...clubForm, chipUnit: e.target.value.toUpperCase() })} /></label>
                        <label className="own-field"><span>Club description</span><input value={clubForm.description} onChange={(e) => setClubForm({ ...clubForm, description: e.target.value })} /></label>
                        <label className="own-field"><span>Chip unit note</span><input value={clubForm.chipUnitNote} onChange={(e) => setClubForm({ ...clubForm, chipUnitNote: e.target.value })} /></label>
                      </div>
                      <label className="own-field" style={{ marginTop: 8 }}><span>Audit reason (required)</span><input required minLength={3} placeholder="Explain club update…" value={clubForm.reason} onChange={(e) => setClubForm({ ...clubForm, reason: e.target.value })} /></label>
                      <div className="own-actions"><button type="submit" className="btn btn-red btn-sm" disabled={busy}>Save club details</button></div>
                    </form>
                  </div>

                  <div className="grid g2">
                    <div className="own-card">
                      <h4>Record Verified Service Credits</h4>
                      <form onSubmit={(e: FormEvent) => {
                        e.preventDefault();
                        if (!creditForm.verified) return;
                        const cents = Math.round(Number(creditForm.amountUsd) * 100);
                        void runAction('Service credits recorded', async () => {
                          await organizerBillingApi.credit(org.userId, cents, creditForm.reference.trim(), creditForm.transactionId.trim());
                          setCreditForm({ amountUsd: '', reference: '', transactionId: '', verified: false });
                        });
                      }}>
                        <div className="own-form-grid">
                          <label className="own-field"><span>USD amount</span><input required type="number" min={0.01} step={0.01} value={creditForm.amountUsd} onChange={(e) => setCreditForm({ ...creditForm, amountUsd: e.target.value, verified: false })} /></label>
                          <label className="own-field"><span>Provider receipt ref</span><input required value={creditForm.reference} onChange={(e) => setCreditForm({ ...creditForm, reference: e.target.value, verified: false })} /></label>
                          <label className="own-field"><span>Transaction hash</span><input required placeholder="0x…" pattern="\s*0[xX][0-9a-fA-F]{64}\s*" title="0x followed by 64 characters" autoComplete="off" value={creditForm.transactionId} onChange={(e) => setCreditForm({ ...creditForm, transactionId: e.target.value, verified: false })} /></label>
                        </div>
                        <label className="row muted small" style={{ gap: 6, marginTop: 8 }}>
                          <input type="checkbox" required checked={creditForm.verified} onChange={(e) => setCreditForm({ ...creditForm, verified: e.target.checked })} />
                          <span>I independently verified this NervixPay receipt.</span>
                        </label>
                        <div className="own-actions"><button type="submit" className="btn btn-gold btn-sm" disabled={busy}>Record service credits</button></div>
                      </form>
                    </div>

                    <div className="own-card">
                      <h4>Sunday Crown Freerolls</h4>
                      <p className="muted small">Status: {org.sundayCrown?.enabled ? `Enabled (first Sunday ${org.sundayCrown.firstSunday}, last ${org.sundayCrown.lastStart || 'none'})` : 'Disabled'}</p>
                      <div className="own-form-grid">
                        <label className="own-field"><span>First Sunday (YYYY-MM-DD)</span><input placeholder="2026-12-20" value={crownForm.firstSunday} onChange={(e) => setCrownForm({ ...crownForm, firstSunday: e.target.value })} /></label>
                        <label className="own-field"><span>Audit reason</span><input placeholder="Reason…" value={crownForm.reason} onChange={(e) => setCrownForm({ ...crownForm, reason: e.target.value })} /></label>
                      </div>
                      <div className="own-actions">
                        <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void runAction('Sunday Crown enabled', async () => { await adminOwnerApi.organizerSundayCrown(org.userId, { enabled: true, firstSunday: crownForm.firstSunday || undefined, publishNow: true, reason: crownForm.reason }); setCrownForm({ ...crownForm, reason: '' }); })}>Enable &amp; Publish</button>
                        <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !org.sundayCrown?.enabled} onClick={() => void runAction('Sunday Crown disabled', async () => { await adminOwnerApi.organizerSundayCrown(org.userId, { enabled: false, reason: crownForm.reason }); setCrownForm({ ...crownForm, reason: '' }); })}>Disable</button>
                      </div>
                    </div>
                  </div>

                  <div className="own-card">
                    <h4>Send Direct Support Message</h4>
                    <div className="row" style={{ gap: 8 }}>
                      <input className="admin-input" style={{ flex: 1 }} placeholder={`Direct message to ${org.nick}…`} value={dmText} onChange={(e) => setDmText(e.target.value)} />
                      <button type="button" className="btn btn-gold btn-sm" disabled={busy || !dmText.trim()} onClick={() => void runAction('Support message sent', async () => { await adminOwnerApi.userMessage(org.userId, dmText); setDmText(''); })}>Send DM</button>
                    </div>
                  </div>
                </>
              )}

              {tab === 'members' && (
                <div className="own-card">
                  <div className="between" style={{ marginBottom: 10 }}>
                    <h4 style={{ margin: 0 }}>Club Members &amp; Join Requests</h4>
                    <input className="admin-input" placeholder="Audit reason for member actions…" value={memberReason} onChange={(e) => setMemberReason(e.target.value)} />
                  </div>
                  <table className="admin-table">
                    <thead><tr><th>User</th><th>Status</th><th>Message</th><th>Rating</th><th>Updated</th><th>Actions</th></tr></thead>
                    <tbody>
                      {!(detail.members || []).length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 14 }}>No club members or requests yet.</td></tr>}
                      {(detail.members || []).map((m: any) => (
                        <tr key={m.user_id}>
                          <td>#{m.user_id} · {m.nick || m.login}</td>
                          <td><span className={`own-badge ${m.status === 'approved' ? 'ok' : m.status === 'pending' ? 'warn' : 'err'}`}>{m.status}</span></td>
                          <td className="muted small">{m.message || '—'}</td>
                          <td>{m.vote_stars ? `${m.vote_stars}★` : '—'}</td>
                          <td className="muted small">{fmtLocalDate(m.updated_at)}</td>
                          <td>
                            <div className="row" style={{ gap: 4 }}>
                              {m.status !== 'approved' && <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void runAction('Member approved', async () => { await adminOwnerApi.organizerMemberDecision(org.userId, m.user_id, { decision: 'approve', reason: memberReason || 'Admin member approval' }); })}>Approve</button>}
                              {m.status !== 'rejected' && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Member rejected', async () => { await adminOwnerApi.organizerMemberDecision(org.userId, m.user_id, { decision: 'reject', reason: memberReason || 'Admin member rejection' }); })}>Reject</button>}
                              <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Member removed', async () => { await adminOwnerApi.organizerMemberDecision(org.userId, m.user_id, { decision: 'remove', reason: memberReason || 'Admin member removal' }); })}>Remove</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'chips' && (
                <>
                  <div className="own-card">
                    <div className="between">
                      <h4 style={{ margin: 0 }}>Cash Chip Operations &amp; Disputes</h4>
                      <input className="admin-input" placeholder="Resolution reason (8+ chars)…" value={chipResolveReason} onChange={(e) => setChipResolveReason(e.target.value)} />
                    </div>
                  </div>
                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '10px 14px' }}><strong>Buyback Requests</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>ID</th><th>Player</th><th>Chips</th><th>Payment</th><th>State</th><th>Actions</th></tr></thead>
                      <tbody>
                        {!(detail.buybacks || []).length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 12 }}>No buybacks.</td></tr>}
                        {(detail.buybacks || []).map((b: any) => (
                          <tr key={b.id}>
                            <td className="muted small">{b.id.slice(0, 8)}</td>
                            <td>#{b.requester_id} · {b.requester_nick || b.requester_login}</td>
                            <td>{b.chips} {org.club.chipUnit}</td>
                            <td className="small">{b.payment_amount} {b.payment_currency}</td>
                            <td><span className={`own-badge ${b.state === 'paid' ? 'ok' : ['disputed', 'reported'].includes(b.state) ? 'warn' : ''}`}>{b.state}</span></td>
                            <td>
                              {['reported', 'disputed'].includes(b.state) && (
                                <div className="row" style={{ gap: 4 }}>
                                  <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void runAction('Buyback confirmed paid', async () => { await adminOwnerApi.stuckResolveBuyback(b.id, 'confirm_paid', chipResolveReason); setChipResolveReason(''); })}>Confirm paid</button>
                                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Buyback returned', async () => { await adminOwnerApi.stuckResolveBuyback(b.id, 'return_to_requester', chipResolveReason); setChipResolveReason(''); })}>Return chips</button>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '10px 14px' }}><strong>Funding Requests &amp; Session Credits</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Type</th><th>ID</th><th>Player</th><th>Amount</th><th>State</th><th>Actions</th></tr></thead>
                      <tbody>
                        {(detail.fundingRequests || []).map((f: any) => (
                          <tr key={`f-${f.id}`}>
                            <td>Funding</td>
                            <td className="muted small">{f.id.slice(0, 8)}</td>
                            <td>#{f.user_id} · {f.user_nick || f.user_login}</td>
                            <td>{f.amount} {org.club.chipUnit} ({usd(f.fee_cents || 0)})</td>
                            <td><span className="own-badge">{f.state}</span></td>
                            <td>{f.state === 'offered' && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Funding cancelled', async () => { await adminOwnerApi.stuckCancelFunding(f.id, chipResolveReason); setChipResolveReason(''); })}>Cancel</button>}</td>
                          </tr>
                        ))}
                        {(detail.sessionCredits || []).map((sc: any) => (
                          <tr key={`sc-${sc.id}`}>
                            <td>Session credit</td>
                            <td className="muted small">{sc.id.slice(0, 8)}</td>
                            <td>#{sc.user_id} · {sc.user_nick || sc.user_login}</td>
                            <td>{sc.amount} {org.club.chipUnit} ({usd(sc.fee_cents)})</td>
                            <td><span className="own-badge">{sc.state}</span></td>
                            <td>
                              {['active', 'awaiting_payment'].includes(sc.state) && (
                                <div className="row" style={{ gap: 4 }}>
                                  <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void runAction('Session credit settled', async () => { await adminOwnerApi.stuckResolveSessionCredit(sc.id, 'mark_settled', chipResolveReason); setChipResolveReason(''); })}>Mark settled</button>
                                  <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runAction('Session credit cancelled', async () => { await adminOwnerApi.stuckResolveSessionCredit(sc.id, 'cancel', chipResolveReason); setChipResolveReason(''); })}>Cancel &amp; unlock</button>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                        {!(detail.fundingRequests?.length || detail.sessionCredits?.length) && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 12 }}>No funding requests or session credits.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {tab === 'resources' && (
                <>
                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '10px 14px' }}><strong>Private Tables ({detail.tables?.length || 0})</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Name</th><th>Game</th><th>Economy</th><th>Seated</th><th>Reconcile</th></tr></thead>
                      <tbody>
                        {!(detail.tables || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 12 }}>No private tables.</td></tr>}
                        {(detail.tables || []).map((t: any) => (
                          <tr key={t.id}>
                            <td>{t.name}</td>
                            <td>{t.game}</td>
                            <td>{t.chip_economy ? 'Cash Chips' : t.play_money ? 'Play Money' : 'Hosted USD'}</td>
                            <td>{t.occupied}/{t.seats}</td>
                            <td>{t.reconcile ? (t.reconcile.reconciled ? <span className="own-badge ok">Balanced ({t.reconcile.held})</span> : <span className="own-badge err">Escrow {t.reconcile.escrow} ≠ Held {t.reconcile.held}</span>) : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '10px 14px' }}><strong>Private Tournaments ({detail.tournaments?.length || 0})</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Name</th><th>Buy-in</th><th>Entrants</th><th>Status</th><th>Start</th></tr></thead>
                      <tbody>
                        {!(detail.tournaments || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 12 }}>No private tournaments.</td></tr>}
                        {(detail.tournaments || []).map((t: any) => (
                          <tr key={t.id}>
                            <td>{t.name}</td>
                            <td>{t.chip_economy ? `${t.buyin}+${t.fee} ${org.club.chipUnit}` : playMoney(t.buyin + t.fee)}</td>
                            <td>{t.entrants}/{t.max_players}</td>
                            <td><span className="own-badge">{t.status}</span></td>
                            <td className="muted small">{fmtLocalDate(t.start_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <MoneyTable title="Entry fees by month" rows={detail.money?.entries} inLabel="Paid by players" outLabel="Given back" />
                  <MoneyTable title="Credit with OpenPlayers by month" rows={detail.money?.service} inLabel="Added" outLabel="Used" />
                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '10px 14px' }}><strong>Service Billing Ledger</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Kind</th><th>Amount</th><th>Reference</th><th>When</th></tr></thead>
                      <tbody>
                        {!(detail.billingLedger || []).length && <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 12 }}>No billing ledger entries.</td></tr>}
                        {(detail.billingLedger || []).map((l: any) => (
                          <tr key={l.id}>
                            <td>{l.kind}</td>
                            <td style={{ color: l.amount_cents >= 0 ? '#7fe0a0' : '#ff9a9a' }}>{usd(l.amount_cents)}</td>
                            <td className="muted small">{l.reference}</td>
                            <td className="muted small">{fmtLocalDate(l.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
