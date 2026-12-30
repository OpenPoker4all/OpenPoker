import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, type StaffRole } from '../lib/api';
import { adminOwnerApi, fmtLocalDate, usd } from '../lib/admin-owner-api';
import { appLocale } from '../lib/appLocale';
import { STAFF_ROLE_NAMES, canHelp, drawerSees } from '../lib/adminForms';
import { useApp } from '../lib/store';
import { actionFailedToast } from '../lib/adminActionToast';
import { playMoney } from '../lib/tournamentMoney';
import { walletAmount, walletName } from '../lib/timelineText';
import { PlayerSanctions } from './admin/PlayerSanctions';
import { AdminTimeline } from './admin/AdminTimeline';

export function AdminPlayerDrawer({
  userId,
  tournaments = [],
  onClose,
  onInspectHand,
  onOpenHand,
  onOpenRecord,
  onRefreshUsers,
}: {
  userId: number;
  tournaments?: any[];
  onClose: () => void;
  onInspectHand?: (hand: any) => void;
  onOpenHand?: (id: string) => void;
  onOpenRecord?: (kind: 'table' | 'tournament', id: string) => void;
  onRefreshUsers?: () => void;
}) {
  const { toast, user: viewer } = useApp();
  const isAdmin = !!viewer?.is_admin;
  const [data, setData] = useState<any | null>(null);
  const [tab, setTab] = useState<'overview' | 'tickets' | 'activity' | 'reports' | 'timeline' | 'sanctions'>('overview');
  const [busy, setBusy] = useState(false);
  const [dmText, setDmText] = useState('');
  const [ticketForm, setTicketForm] = useState({ kind: 'value' as 'value' | 'seat', value: '1000', targetTournamentId: '', expiresAt: '', reason: '' });
  const [revokeReason, setRevokeReason] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await adminOwnerApi.userDetails(userId));
    } catch (e: any) {
      toast({ kind: 'error', title: 'Player 360', body: e?.message || 'Load failed' });
    }
  }, [userId, toast]);

  useEffect(() => { void load(); }, [load]);

  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast({ kind: 'success', title: label });
      await load();
      onRefreshUsers?.();
    } catch (e: any) {
      toast(actionFailedToast(label, e));
    } finally {
      setBusy(false);
    }
  };

  const u = data?.user;
  const sees = drawerSees(viewer);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" style={{ width: 'min(940px, calc(100vw - 24px))', maxWidth: '940px' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Player 360° Support · #{userId}{u ? ` · ${u.nick} (@${u.login})` : ''}</h3>
          <button type="button" className="title-icon" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body" style={{ maxHeight: '78vh', overflowY: 'auto' }}>
          {!data ? (
            <p className="muted">Loading player dossier…</p>
          ) : (
            <>
              <div className="own-card" style={{ marginBottom: 12 }}>
                <div className="between" style={{ gap: 10, flexWrap: 'wrap' }}>
                  <div>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <strong>{u.nick}</strong>
                      <span className="muted">@{u.login}</span>
                      {sees.contact && <span className="muted small">{u.email || 'no email'}</span>}
                      {u.is_admin && <span className="own-badge warn">Admin</span>}
                      {u.staff_role && <span className="own-badge warn">{STAFF_ROLE_NAMES[u.staff_role as StaffRole]}</span>}
                      {u.is_organizer && <span className="own-badge ok">Organizer</span>}
                      {u.is_creator && <span className="own-badge ok">Creator</span>}
                      {u.banned && <span className="own-badge err">Banned</span>}
                      {u.chat_muted && <span className="own-badge err">Muted</span>}
                    </div>
                    <div className="muted small" style={{ marginTop: 4 }}>
                      Active sessions: {data.activeSessionsCount} · Live seats: {data.liveSeats?.length || 0} · Registered events: {data.tournamentsRegistered?.length || 0} · Joined {fmtLocalDate(u.created_at)}
                    </div>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    {canHelp(viewer, 'revoke_sessions') && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Sessions revoked', async () => { await api.admin.userAction(userId, { action: 'revoke_sessions' }); })}>Revoke all sessions</button>}
                    {canHelp(viewer, 'kick_tables') && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Removed from live tables', async () => { await api.admin.userAction(userId, { action: 'kick_tables' }); })}>Kick from live tables</button>}
                  </div>
                </div>
                <div className="own-kpis" style={{ marginTop: 10, marginBottom: 0 }}>
                  <div className="own-kpi"><span>Play Money</span><b>{playMoney(u.balance)}</b></div>
                  <div className="own-kpi"><span>Tickets</span><b>{u.tickets}</b></div>
                  <div className="own-kpi"><span>Gems / VIP</span><b>{u.gems} / VIP {u.vip_level}</b></div>
                  {sees.contact && <div className="own-kpi"><span>OpenPlayers Credits</span><b>{usd(data.serviceBilling?.balance_cents || 0)}</b></div>}
                </div>
              </div>

              {canHelp(viewer, 'message') && <div className="own-card" style={{ marginBottom: 12 }}>
                <div className="row" style={{ gap: 8 }}>
                  <input className="admin-input" style={{ flex: 1 }} placeholder={`Send direct support message to ${u.nick}…`} value={dmText} onChange={(e) => setDmText(e.target.value)} />
                  <button type="button" className="btn btn-gold btn-sm" disabled={busy || !dmText.trim()} onClick={() => void run('Support DM sent', async () => { await adminOwnerApi.userMessage(userId, dmText); setDmText(''); })}>Send message</button>
                </div>
              </div>}

              <div className="own-tabs">
                {([
                  ['overview', 'Overview & Clubs'],
                  ...(isAdmin && onOpenHand ? [['timeline', 'Timeline']] as const : []),
                  ...(sees.sanctions ? [['sanctions', 'Warnings and bans']] as const : []),
                  ...(sees.contact ? [['tickets', `Tickets & Coupons (${(data.tickets?.length || 0) + (data.clubCoupons?.length || 0)})`]] as const : []),
                  ...(sees.activity ? [['activity', `Transactions & Hands (${(data.recentTransactions?.length || 0) + (data.recentHands?.length || 0)})`]] as const : []),
                  ['reports', sees.contact ? `Reports & Orders (${(data.reports?.length || 0) + (data.clubEntryOrders?.length || 0)})` : `Reports (${data.reports?.length || 0})`],
                ] as const).map(([k, lbl]) => (
                  <button key={k} type="button" className={`own-tab${tab === k ? ' is-active' : ''}`} onClick={() => setTab(k)}>{lbl}</button>
                ))}
              </div>

              {tab === 'timeline' && onOpenHand && <AdminTimeline kind="player" id={String(userId)} onHand={onOpenHand} onRecord={onOpenRecord} />}

              {tab === 'sanctions' && sees.sanctions && <PlayerSanctions player={u} isSelf={u.id === viewer?.id} onChanged={() => { void load(); onRefreshUsers?.(); }} />}

              {tab === 'overview' && (
                <>
                  {!!(data.liveSeats || []).length && (
                    <div className="own-card" style={{ padding: 0, marginBottom: 10 }}>
                      <div style={{ padding: '8px 12px' }}><strong>Live Table Seats</strong></div>
                      <table className="admin-table">
                        <thead><tr><th>Table</th><th>Seat</th><th>Stack</th><th>State</th></tr></thead>
                        <tbody>
                          {data.liveSeats.map((s: any) => (
                            <tr key={`${s.tableId}-${s.seat}`}>
                              <td>{s.tableName}</td><td>#{s.seat + 1}</td><td>{playMoney(s.stack)}</td>
                              <td>{s.sittingOut ? 'Sitting out' : s.away ? 'Away' : 'Active'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <div className="grid g2">
                    <div className="own-card" style={{ padding: 0 }}>
                      <div style={{ padding: '8px 12px' }}><strong>Club Memberships ({data.clubMemberships?.length || 0})</strong></div>
                      <table className="admin-table">
                        <thead><tr><th>Club</th><th>Status</th><th>Updated</th></tr></thead>
                        <tbody>
                          {!(data.clubMemberships || []).length && <tr><td colSpan={3} className="muted" style={{ textAlign: 'center', padding: 10 }}>No club memberships.</td></tr>}
                          {(data.clubMemberships || []).map((c: any) => (
                            <tr key={c.organizer_id}>
                              <td>{c.club_name || c.organizer_nick || `Club #${c.organizer_id}`}</td>
                              <td><span className="own-badge">{c.status}</span></td>
                              <td className="muted small">{fmtLocalDate(c.updated_at)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {sees.contact && <div className="own-card" style={{ padding: 0 }}>
                      <div style={{ padding: '8px 12px' }}><strong>Club Cash Chip Balances ({data.chipBalances?.length || 0})</strong></div>
                      <table className="admin-table">
                        <thead><tr><th>Club</th><th>Balance</th><th>Session credit lock</th></tr></thead>
                        <tbody>
                          {!(data.chipBalances || []).length && <tr><td colSpan={3} className="muted" style={{ textAlign: 'center', padding: 10 }}>No club Cash Chips.</td></tr>}
                          {(data.chipBalances || []).map((b: any) => (
                            <tr key={b.organizer_id}>
                              <td>{b.organizer_nick || `Organizer #${b.organizer_id}`}</td>
                              <td>{Number(b.balance || 0).toLocaleString(appLocale())}</td>
                              <td>{b.session_credit_locked ? <span className="own-badge warn">Locked</span> : 'Open'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>}
                  </div>
                </>
              )}

              {tab === 'tickets' && (
                <>
                  {isAdmin && <div className="own-card" style={{ marginBottom: 10 }}>
                    <h4>Grant Typed Ticket</h4>
                    <form onSubmit={(e: FormEvent) => {
                      e.preventDefault();
                      void run('Ticket granted', async () => {
                        await adminOwnerApi.userTickets(userId, {
                          action: 'grant',
                          kind: ticketForm.kind,
                          ...(ticketForm.kind === 'value' ? { value: Number(ticketForm.value) } : { targetTournamentId: ticketForm.targetTournamentId }),
                          ...(ticketForm.expiresAt ? { expiresAt: new Date(ticketForm.expiresAt).toISOString() } : {}),
                          reason: ticketForm.reason,
                        });
                        setTicketForm({ ...ticketForm, reason: '' });
                      });
                    }}>
                      <div className="own-form-grid">
                        <label className="own-field">
                          <span>Ticket type</span>
                          <select value={ticketForm.kind} onChange={(e) => setTicketForm({ ...ticketForm, kind: e.target.value as any })}>
                            <option value="value">Value ticket (Play Money cents)</option>
                            <option value="seat">Seat ticket (specific tournament)</option>
                          </select>
                        </label>
                        {ticketForm.kind === 'value' ? (
                          <label className="own-field"><span>Value (cents, e.g. 1000 = 10 PLAY)</span><input type="number" min={1} required value={ticketForm.value} onChange={(e) => setTicketForm({ ...ticketForm, value: e.target.value })} /></label>
                        ) : (
                          <label className="own-field">
                            <span>Target tournament</span>
                            <select required value={ticketForm.targetTournamentId} onChange={(e) => setTicketForm({ ...ticketForm, targetTournamentId: e.target.value })}>
                              <option value="">Choose tournament</option>
                              {tournaments.filter((t) => t.status === 'registering').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                          </label>
                        )}
                        <label className="own-field"><span>Expiry (optional)</span><input type="datetime-local" value={ticketForm.expiresAt} onChange={(e) => setTicketForm({ ...ticketForm, expiresAt: e.target.value })} /></label>
                        <label className="own-field"><span>Audit reason (required)</span><input required minLength={3} placeholder="Support grant reason…" value={ticketForm.reason} onChange={(e) => setTicketForm({ ...ticketForm, reason: e.target.value })} /></label>
                      </div>
                      <div className="own-actions"><button type="submit" className="btn btn-gold btn-sm" disabled={busy}>Grant ticket</button></div>
                    </form>
                  </div>}

                  <div className="own-card" style={{ padding: 0, marginBottom: 10 }}>
                    <div className="between" style={{ padding: '8px 12px' }}>
                      <strong>Typed Tickets ({data.tickets?.length || 0})</strong>
                      {isAdmin && <input className="admin-input" placeholder="Revoke reason…" value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} />}
                    </div>
                    <table className="admin-table">
                      <thead><tr><th>ID</th><th>Kind</th><th>Value / Target</th><th>State</th><th>Expires</th><th>Actions</th></tr></thead>
                      <tbody>
                        {!(data.tickets || []).length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 10 }}>No typed tickets.</td></tr>}
                        {(data.tickets || []).map((tk: any) => (
                          <tr key={tk.id}>
                            <td>{tk.id}</td>
                            <td>{tk.kind}</td>
                            <td>{tk.kind === 'value' ? playMoney(tk.value || 0) : (tk.target_name || tk.target_tournament_id)}</td>
                            <td><span className={`own-badge ${tk.state === 'issued' ? 'ok' : ''}`}>{tk.state}</span></td>
                            <td className="muted small">{tk.expires_at ? fmtLocalDate(tk.expires_at) : 'No expiry'}</td>
                            <td>{isAdmin && tk.state === 'issued' && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Ticket revoked', async () => { await adminOwnerApi.userTickets(userId, { action: 'revoke', ticketId: tk.id, reason: revokeReason || 'Revoked by support' }); setRevokeReason(''); })}>Revoke</button>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '8px 12px' }}><strong>Club Coupons ({data.clubCoupons?.length || 0}) &amp; Welcome Coupons ({data.welcomeCoupons?.length || 0})</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Code / Role</th><th>Issued</th><th>Remaining / Status</th><th>Created / Expires</th></tr></thead>
                      <tbody>
                        {(data.clubCoupons || []).map((c: any) => (
                          <tr key={c.source_order}><td><code>{c.code || '—'}</code></td><td>{usd(c.issued_cents)}</td><td>{usd(c.remaining_cents)}</td><td className="muted small">{fmtLocalDate(c.created_at)}</td></tr>
                        ))}
                        {(data.welcomeCoupons || []).map((w: any) => (
                          <tr key={w.role}><td>Welcome ({w.role})</td><td>{usd(w.amount_cents)}</td><td>{w.claimed_at ? 'Claimed' : 'Unclaimed'}</td><td className="muted small">{fmtLocalDate(w.expires_at)}</td></tr>
                        ))}
                        {!(data.clubCoupons?.length || data.welcomeCoupons?.length) && <tr><td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 10 }}>No coupons.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {tab === 'activity' && (
                <>
                  <div className="own-card" style={{ padding: 0, marginBottom: 10 }}>
                    <div style={{ padding: '8px 12px' }}><strong>Recent Hands ({data.recentHands?.length || 0})</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Hand</th><th>Table</th><th>Game</th><th>Pot</th><th>When</th><th>Action</th></tr></thead>
                      <tbody>
                        {!(data.recentHands || []).length && <tr><td colSpan={6} className="muted" style={{ textAlign: 'center', padding: 10 }}>No recent hands.</td></tr>}
                        {(data.recentHands || []).map((h: any) => (
                          <tr key={h.hand_id}>
                            <td className="muted small">#{h.hand_no}</td>
                            <td>{h.table_name}</td>
                            <td>{h.game}</td>
                            <td>{playMoney(h.pot || 0)}</td>
                            <td className="muted small">{fmtLocalDate(h.created_at)}</td>
                            <td>
                              {onInspectHand && sees.hands && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={async () => {
                                  try { const res = await api.admin.hand(h.hand_id); onInspectHand(res.hand); }
                                  catch (e: any) { toast({ kind: 'error', title: 'Hand unavailable', body: e?.message }); }
                                }}>Replay</button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '8px 12px' }}><strong>Recent Wallet Transactions ({data.recentTransactions?.length || 0})</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Kind</th><th>Currency</th><th>Amount</th><th>Memo</th><th>When</th></tr></thead>
                      <tbody>
                        {!(data.recentTransactions || []).length && <tr><td colSpan={5} className="muted" style={{ textAlign: 'center', padding: 10 }}>No recent transactions.</td></tr>}
                        {(data.recentTransactions || []).map((t: any) => (
                          <tr key={t.id}>
                            <td>{t.kind}</td>
                            <td>{walletName(t.currency)}</td>
                            <td>{walletAmount(t.currency, t.amount)}</td>
                            <td className="muted small">{t.memo}</td>
                            <td className="muted small">{fmtLocalDate(t.created_at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}

              {tab === 'reports' && (
                <div className="grid g2">
                  <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '8px 12px' }}><strong>Reports Involving Player ({data.reports?.length || 0})</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Reporter → Target</th><th>Reason</th><th>Status</th></tr></thead>
                      <tbody>
                        {!(data.reports || []).length && <tr><td colSpan={3} className="muted" style={{ textAlign: 'center', padding: 10 }}>No reports.</td></tr>}
                        {(data.reports || []).map((r: any) => (
                          <tr key={r.id}><td>{r.reporter_nick} → {r.target_nick}</td><td>{r.reason}</td><td><span className="own-badge">{r.status}</span></td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {sees.contact && <div className="own-card" style={{ padding: 0 }}>
                    <div style={{ padding: '8px 12px' }}><strong>Club Entry Orders ({data.clubEntryOrders?.length || 0})</strong></div>
                    <table className="admin-table">
                      <thead><tr><th>Club</th><th>Fee</th><th>Status</th></tr></thead>
                      <tbody>
                        {!(data.clubEntryOrders || []).length && <tr><td colSpan={3} className="muted" style={{ textAlign: 'center', padding: 10 }}>No club entry orders.</td></tr>}
                        {(data.clubEntryOrders || []).map((o: any) => (
                          <tr key={o.id}><td>{o.club_name || `Club #${o.organizer_id}`}</td><td>{usd(o.fee_cents)}</td><td><span className="own-badge">{o.admin_resolution || o.status}</span></td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
