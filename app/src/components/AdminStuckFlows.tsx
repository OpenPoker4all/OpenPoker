import { useCallback, useEffect, useState } from 'react';
import { api, type AdminStuckFlows as StuckFlows } from '../lib/api';
import { useApp } from '../lib/store';
import { appLocale } from '../lib/appLocale';

/** What each group is and where it is resolved; the panel itself only reports. */
const GROUPS: { key: string; title: string; fix: string }[] = [
  { key: 'disputedSpinRounds', title: 'Disputed Cash Chip Spin rounds', fix: 'Pay each verified place: POST /api/admin/marketplace/chips/spin/:roundId/resolve (needs a written reason).' },
  { key: 'committedSpinRounds', title: 'Cash Chip Spin rounds committed for hours', fix: 'The table errored mid-game. A restart aborts unpaid rounds and refunds every stake; part-paid rounds become disputed.' },
  { key: 'pausedChipEvents', title: 'Paused Cash Chip events', fix: 'A payout failed. Award the remaining escrow: POST /api/admin/marketplace/chips/tournaments/:id/resolve.' },
  { key: 'chipEventsPastStart', title: 'Cash Chip events past their start', fix: 'Too few players to start. Tournaments → Cancel & refund returns every ticket to its holder.' },
  { key: 'openChipSessions', title: 'Cash Chip seats open for hours', fix: 'Usually a table in financial error. A restart closes every open seat and returns the chips held.' },
  { key: 'waitingBuybacks', title: 'Buybacks waiting on the organizer', fix: 'Reported or disputed: POST /api/admin/marketplace/chips/buybacks/:id/resolve. Requested: the organizer accepts or rejects.' },
  { key: 'openSessionCredits', title: 'Session credit lines still open', fix: 'The borrower\'s wallet is locked until the participants finish and settle it.' },
  { key: 'offeredFunding', title: 'Funding offers with checkout started', fix: 'Chips wait on payment-provider clearance; the organizer cancels once it clears.' },
];

const cell = (value: unknown) => (value == null ? '—' : String(value));

/** Admin console "Stuck flows": Cash Chip and Spin states that hold chips with nothing resolving them. */
export function AdminStuckFlows() {
  const { toast } = useApp();
  const [data, setData] = useState<StuckFlows | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api.admin.stuckFlows()); }
    catch (e: unknown) { toast({ kind: 'error', title: 'Stuck flows', body: e instanceof Error ? e.message : 'Failed to load' }); }
    finally { setLoading(false); }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  return (
    <>
      <h2 className="admin-title">Stuck flows</h2>
      <div className="admin-card">
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <strong>{data ? (data.total ? `${data.total} item${data.total === 1 ? '' : 's'} need attention` : 'Nothing is stuck') : 'Checking…'}</strong>
          {data && <small>Checked {new Date(data.checkedAt).toLocaleTimeString(appLocale())} · rows older than {data.stuckAfterHours}h</small>}
          <button className="btn btn-ghost btn-sm" disabled={loading} onClick={load}>Refresh</button>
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
                <thead><tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>{rows.map((row, i) => <tr key={i}>{columns.map((c) => <td key={c}>{cell(row[c])}</td>)}</tr>)}</tbody>
              </table>
            )}
          </div>
        );
      })}
    </>
  );
}
