// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, AdminReport, AdminReportStatus } from '../../lib/api';
import type { NewCase } from '../../lib/admin-control-api';
import { useApp } from '../../lib/store';
import { Pager } from './Pager';

const PAGE_SIZE = 50;
const EXPORT_PAGE_SIZE = 200;
const STATUSES: { value: AdminReportStatus; label: string }[] = [
  { value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }, { value: 'dismissed', label: 'Dismissed' }, { value: 'all', label: 'All reports' },
];
const COLUMNS = ['id', 'reporter_nick', 'target_nick', 'reason', 'detail', 'hand_id', 'status', 'created_at', 'resolved_at'] as const;
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');
// Players write the reason and detail, so a cell that a spreadsheet would run as a formula is quoted.
const csvCell = (value: unknown) => {
  const raw = String(value ?? '');
  return `"${(/^\s*[=+\-@]/.test(raw) ? `'${raw}` : raw).replace(/"/g, '""')}"`;
};

async function everyReport(status: AdminReportStatus): Promise<AdminReport[]> {
  const rows: AdminReport[] = [];
  for (;;) {
    const page = await api.admin.reports({ status, limit: EXPORT_PAGE_SIZE, offset: rows.length });
    rows.push(...page.reports);
    if (!page.reports.length || rows.length >= page.total) return rows;
  }
}

/** Admin console "Player reports": every report, by status, a page at a time. */
export function AdminReports({ onHand, onChanged, onCase }: { onHand: (hand: unknown) => void; onChanged: () => void; onCase?: (body: NewCase) => void }) {
  const { toast } = useApp();
  const [status, setStatus] = useState<AdminReportStatus>('open');
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<{ reports: AdminReport[]; total: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    setPage(null);
    setError('');
    try {
      const next = await api.admin.reports({ status, limit: PAGE_SIZE, offset });
      if (turn !== latest.current) return;
      // Closing the last report of a page empties it: step back.
      if (!next.reports.length && offset > 0) { setOffset(Math.max(0, offset - PAGE_SIZE)); return; }
      setPage(next); setError('');
    } catch (e: unknown) { if (turn === latest.current) setError(errorText(e)); }
  }, [status, offset]);
  useEffect(() => { void load(); }, [load, revision]);

  const close = async (report: AdminReport, action: 'resolve' | 'dismiss') => {
    setBusy(true);
    try {
      await api.admin.reportAction(report.id, action);
      toast({ kind: 'success', title: action === 'resolve' ? 'Report resolved' : 'Report dismissed' });
      onChanged();
    } catch (e: unknown) { toast({ kind: 'error', title: 'Report not changed', body: errorText(e) }); }
    setRevision(value => value + 1);
    setBusy(false);
  };
  const openHand = async (id: string) => {
    try { onHand((await api.admin.hand(id)).hand); }
    catch (e: unknown) { toast({ kind: 'error', title: 'Hand unavailable', body: errorText(e) }); }
  };
  const exportCsv = async () => {
    setBusy(true);
    try {
      const lines = [COLUMNS.join(','), ...(await everyReport(status)).map((row) => COLUMNS.map((column) => csvCell(row[column])).join(','))];
      const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = 'player-reports.csv'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (e: unknown) { toast({ kind: 'error', title: 'Export failed', body: errorText(e) }); }
    setBusy(false);
  };

  return (
    <>
      <div className="between" style={{ marginBottom: 10 }}>
        <h2 className="admin-title" style={{ margin: 0 }}>Player reports</h2>
        <div className="row">
          <select className="admin-input" aria-label="Report status" value={status} onChange={(e) => { setStatus(e.target.value as AdminReportStatus); setOffset(0); }}>
            {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={busy || !page?.total}>Export CSV</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void load()}>Refresh</button>
        </div>
      </div>
      {error && <div className="own-notice err" role="alert">Reports could not be loaded: {error}</div>}
      <div className="admin-card" style={{ padding: 0 }}>
        <table className="admin-table">
          <thead><tr><th>#</th><th>Reporter</th><th>Target</th><th>Reason</th><th>Details</th><th>Hand</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
          <tbody>
            {(page?.reports ?? []).map((r) => (
              <tr key={r.id}>
                <td>{r.id}</td><td>{r.reporter_nick}</td><td><b>{r.target_nick}</b> <span className="muted small">#{r.target_id}</span></td><td>{r.reason}</td>
                <td className="muted">{r.detail}</td>
                <td className="muted small">{r.hand_id || '—'}</td>
                <td><span className={'tag ' + (r.status === 'open' ? 'red' : r.status === 'resolved' ? 'live' : '')}>{r.status}</span></td>
                <td className="muted">{r.created_at?.slice(0, 16)}</td>
                <td><div className="row" style={{ gap: 3 }}>
                  {r.hand_id && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void openHand(r.hand_id!)}>Hand</button>}
                  {r.status === 'open' && <button type="button" className="btn btn-gold btn-sm" disabled={busy} onClick={() => void close(r, 'resolve')}>Resolve</button>}
                  {r.status === 'open' && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void close(r, 'dismiss')}>Dismiss</button>}
                  {onCase && r.status === 'open' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onCase({ title: `${r.target_nick} · ${r.reason}`.slice(0, 120), reportId: r.id })}>Open a case</button>}
                </div></td>
              </tr>
            ))}
            {page && !page.reports.length && <tr><td colSpan={9}><div className="empty-state">{status === 'open' ? 'No open reports.' : 'No reports.'}</div></td></tr>}
          </tbody>
        </table>
      </div>
      {page && <Pager offset={offset} size={PAGE_SIZE} total={page.total} noun="reports" onOffset={setOffset} />}
    </>
  );
}
