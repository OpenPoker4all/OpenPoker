import { useCallback, useEffect, useState } from 'react';
import { api, type AdminStuckFlows as StuckFlows } from '../lib/api';
import { adminOwnerApi } from '../lib/admin-owner-api';
import { useApp } from '../lib/store';
import { actionFailedToast } from '../lib/adminActionToast';
import { appLocale } from '../lib/appLocale';

/** What each group is and where it is resolved. */
const GROUPS: { key: string; title: string; fix: string }[] = [
  { key: 'disputedSpinRounds', title: 'Disputed Cash Chip Spin rounds', fix: 'Pay each verified place or abort if unstarted (needs a written reason).' },
  { key: 'committedSpinRounds', title: 'Cash Chip Spin rounds committed for hours', fix: 'The table errored mid-game. Abort unpaid rounds to refund every stake, or inspect participants.' },
  { key: 'pausedChipEvents', title: 'Paused Cash Chip events', fix: 'A payout failed. Inspect escrow & award remaining chips through the resolver below.' },
  { key: 'chipEventsPastStart', title: 'Cash Chip events past their start', fix: 'Too few players to start. Cancel & refund returns every ticket to its holder.' },
  { key: 'openChipSessions', title: 'Cash Chip seats open for hours', fix: 'Usually a table in financial error. Close open seat to return held chips to the player wallet.' },
  { key: 'waitingBuybacks', title: 'Buybacks waiting on the organizer', fix: 'Reported or disputed buybacks can be confirmed paid or returned to the requester.' },
  { key: 'openSessionCredits', title: 'Session credit lines still open', fix: 'The borrower wallet is locked until settled or cancelled & reclaimed.' },
  { key: 'offeredFunding', title: 'Funding offers with checkout started', fix: 'Chips wait on payment-provider clearance; cancel once confirmed unpaid.' },
  { key: 'stalePlayMoneyEvents', title: 'Play Money events running for over 12 hours', fix: 'Usually its tables ended without finishing it. Check first: a long event can still be live. Cancel & refund runs the standard admin cancel, which closes the event and refunds players under its cancellation rules.' },
];

const cell = (value: unknown) => (value == null ? '—' : String(value));

/** Admin console "Stuck flows": Cash Chip and Spin states that hold chips and long-running Play Money events, with actionable resolution tools. */
export function AdminStuckFlows() {
  const { toast } = useApp();
  const [data, setData] = useState<StuckFlows | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [spinModal, setSpinModal] = useState<{ round: any; participants: any[]; userId: string; place: string } | null>(null);
  const [eventModal, setEventModal] = useState<{ event: any; escrow: any[]; tickets: any[]; awardsJson: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api.admin.stuckFlows()); }
    catch (e: unknown) { toast({ kind: 'error', title: 'Stuck flows', body: e instanceof Error ? e.message : 'Failed to load' }); }
    finally { setLoading(false); }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast({ kind: 'success', title: label });
      setReason('');
      await load();
    } catch (e: unknown) {
      toast(actionFailedToast(label, e));
      // A refused cancel means the row is out of date: show the list as it is now.
      if ((e as { code?: string }).code === 'event_changed') await load();
    } finally {
      setBusy(false);
    }
  };

  const openSpinInspector = async (roundId: string) => {
    try {
      const info = await adminOwnerApi.stuckInspectSpin(roundId);
      setSpinModal({
        round: info.round,
        participants: info.participants || [],
        userId: String(info.participants?.[0]?.user_id || ''),
        place: '1',
      });
    } catch (e: any) {
      toast({ kind: 'error', title: 'Spin inspect failed', body: e?.message });
    }
  };

  const openEventInspector = async (tournamentId: string) => {
    try {
      const info = await adminOwnerApi.stuckInspectTournament(tournamentId);
      setEventModal({
        event: info.event,
        escrow: info.escrow || [],
        tickets: info.tickets || [],
        awardsJson: '[]',
      });
    } catch (e: any) {
      toast({ kind: 'error', title: 'Event inspect failed', body: e?.message });
    }
  };

  const renderActions = (key: string, row: any) => {
    if (key === 'disputedSpinRounds') {
      return <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void openSpinInspector(row.id)}>Resolve places</button>;
    }
    if (key === 'committedSpinRounds') {
      return <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Spin round aborted', async () => { await adminOwnerApi.stuckAbortSpin(row.id, reason); })}>Abort &amp; refund</button>;
    }
    if (key === 'pausedChipEvents') {
      return <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void openEventInspector(row.id)}>Inspect &amp; resolve</button>;
    }
    if (key === 'chipEventsPastStart') {
      return <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => { if (window.confirm(`Cancel "${row.name}" and refund every entry?`)) void run('Event cancelled & refunded', async () => { await api.admin.cancelTournament(row.id, row.start_at, row.run_id); }); }}>Cancel &amp; refund</button>;
    }
    if (key === 'openChipSessions') {
      return <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void run('Chip session closed', async () => { await adminOwnerApi.stuckCloseChipSession(row.session_id, reason); })}>Close &amp; return chips</button>;
    }
    if (key === 'waitingBuybacks') {
      return ['reported', 'disputed'].includes(row.state) ? (
        <div className="row" style={{ gap: 4 }}>
          <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void run('Buyback confirmed paid', async () => { await adminOwnerApi.stuckResolveBuyback(row.id, 'confirm_paid', reason); })}>Confirm paid</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Buyback returned', async () => { await adminOwnerApi.stuckResolveBuyback(row.id, 'return_to_requester', reason); })}>Return chips</button>
        </div>
      ) : <span className="muted small">Awaiting organizer</span>;
    }
    if (key === 'openSessionCredits') {
      return (
        <div className="row" style={{ gap: 4 }}>
          <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void run('Session credit settled', async () => { await adminOwnerApi.stuckResolveSessionCredit(row.id, 'mark_settled', reason); })}>Mark settled</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Session credit cancelled', async () => { await adminOwnerApi.stuckResolveSessionCredit(row.id, 'cancel', reason); })}>Cancel &amp; unlock</button>
        </div>
      );
    }
    if (key === 'stalePlayMoneyEvents') {
      return <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (window.confirm(`Cancel the Play Money event "${row.name}"? Players are refunded under its cancellation rules.`)) void run('Event cancelled & refunded', async () => { await api.admin.cancelTournament(row.id, row.start_at, row.run_id); }); }}>Cancel &amp; refund</button>;
    }
    if (key === 'offeredFunding') {
      return <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void run('Funding cancelled', async () => { await adminOwnerApi.stuckCancelFunding(row.id, reason); })}>Cancel offer</button>;
    }
    return null;
  };

  return (
    <>
      <h2 className="admin-title">Stuck flows</h2>
      <div className="admin-card">
        <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong>{data ? (data.total ? `${data.total} item${data.total === 1 ? '' : 's'} need attention` : 'Nothing is stuck') : 'Checking…'}</strong>
          {data && <small>Checked {new Date(data.checkedAt).toLocaleTimeString(appLocale())} · rows older than {data.stuckAfterHours}h</small>}
          <button className="btn btn-ghost btn-sm" disabled={loading} onClick={load}>Refresh</button>
          {Boolean(data?.total) && <input className="admin-input" style={{ flex: 1, minWidth: 240 }} aria-label="Reason" placeholder="Reason for the audit log, at least 8 characters" value={reason} onChange={(e) => setReason(e.target.value)} />}
        </div>
      </div>
      {data && GROUPS.map(({ key, title, fix }) => {
        const rows = data.groups[key] || [];
        const error = data.errors[key];
        if (!rows.length && !error) return null;
        const columns = rows.length ? Object.keys(rows[0]) : [];
        return (
          <div className="admin-card" key={key} style={{ marginTop: 12 }}>
            <h3 style={{ margin: 0 }}>{title} <span className="tag red">{rows.length}</span></h3>
            <p style={{ margin: '6px 0 10px' }}>{fix}</p>
            {error && <p role="alert">Could not check: {error}</p>}
            {rows.length > 0 && (
              <table className="admin-table">
                <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}<th>Action</th></tr></thead>
                <tbody>{rows.map((row, i) => <tr key={i}>{columns.map((c) => <td key={c}>{cell(row[c])}</td>)}<td>{renderActions(key, row)}</td></tr>)}</tbody>
              </table>
            )}
          </div>
        );
      })}

      {spinModal && (
        <div className="modal-backdrop" onClick={() => setSpinModal(null)}>
          <div className="modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><h3>Resolve Spin Round · {spinModal.round.id}</h3><button type="button" className="title-icon" onClick={() => setSpinModal(null)}>✕</button></div>
            <div className="modal-body">
              <pre style={{ maxHeight: 160, overflow: 'auto', fontSize: 12 }}>{JSON.stringify(spinModal.participants, null, 2)}</pre>
              <div className="own-form-grid" style={{ marginTop: 10 }}>
                <label className="own-field">
                  <span>Winner user ID</span>
                  <select value={spinModal.userId} onChange={(e) => setSpinModal({ ...spinModal, userId: e.target.value })}>
                    {spinModal.participants.map((p) => <option key={p.user_id} value={p.user_id}>User #{p.user_id} (place {p.place || '?'})</option>)}
                  </select>
                </label>
                <label className="own-field">
                  <span>Verified place (1-3)</span>
                  <input type="number" min={1} max={3} value={spinModal.place} onChange={(e) => setSpinModal({ ...spinModal, place: e.target.value })} />
                </label>
              </div>
              <label className="own-field" style={{ marginTop: 8 }}><span>Resolution reason (8+ chars)</span><input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-dark" onClick={() => setSpinModal(null)}>Close</button>
              <button type="button" className="btn btn-gold" disabled={busy} onClick={() => void run('Spin place paid', async () => { await adminOwnerApi.stuckResolveSpin(spinModal.round.id, { userId: Number(spinModal.userId), place: Number(spinModal.place), reason }); setSpinModal(null); })}>Pay verified place</button>
            </div>
          </div>
        </div>
      )}

      {eventModal && (
        <div className="modal-backdrop" onClick={() => setEventModal(null)}>
          <div className="modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head"><h3>Resolve Cash Chip Event · {eventModal.event.name}</h3><button type="button" className="title-icon" onClick={() => setEventModal(null)}>✕</button></div>
            <div className="modal-body">
              <p className="muted small">Escrow balances: {JSON.stringify(eventModal.escrow)}</p>
              <pre style={{ maxHeight: 140, overflow: 'auto', fontSize: 12 }}>{JSON.stringify(eventModal.tickets, null, 2)}</pre>
              <label className="own-field">
                <span>Awards JSON array (e.g. [{"{\"userId\":2,\"amount\":1000}"}])</span>
                <textarea rows={3} value={eventModal.awardsJson} onChange={(e) => setEventModal({ ...eventModal, awardsJson: e.target.value })} />
              </label>
              <label className="own-field" style={{ marginTop: 8 }}><span>Resolution reason (8+ chars)</span><input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-dark" onClick={() => setEventModal(null)}>Close</button>
              <button type="button" className="btn btn-gold" disabled={busy} onClick={() => void run('Cash Chip event resolved', async () => { const awards = JSON.parse(eventModal.awardsJson); await adminOwnerApi.stuckResolveTournament(eventModal.event.id, awards, reason); setEventModal(null); })}>Award remaining escrow</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
