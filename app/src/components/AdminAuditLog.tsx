import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, AdminAuditFilters, AdminAuditRow } from '../lib/api';
import { useApp } from '../lib/store';
import { HistoryStatus } from './admin/HistoryStatus';
import { LogPager } from './admin/Pager';

const LIMIT_OPTIONS = [50, 200, 500, 1000] as const;
const DEFAULT_FILTERS: AdminAuditFilters = Object.freeze({ actor: '', action: '', q: '', limit: 200 });

const errorText = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** Admin console "Audit log" section: filter by actor, action and detail text, export as CSV. */
export function AdminAuditLog() {
  const { toast } = useApp();
  const [draft, setDraft] = useState<AdminAuditFilters>(DEFAULT_FILTERS);
  const [applied, setApplied] = useState<AdminAuditFilters>(DEFAULT_FILTERS);
  const [rows, setRows] = useState<AdminAuditRow[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [cursors, setCursors] = useState<number[]>([]);
  const [undoing, setUndoing] = useState<number | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const [revision, setRevision] = useState(0);
  const latest = useRef(0); // Only the newest load may fill the page.
  const load = useCallback(async (filters: AdminAuditFilters) => {
    const turn = ++latest.current;
    setRows(null);
    setHasMore(false);
    try {
      const page = await api.admin.audit(filters);
      if (turn !== latest.current) return;
      setRows(page.log); setHasMore(page.hasMore);
    }
    catch (e: unknown) { if (turn === latest.current) toast({ kind: 'error', title: 'Audit log', body: errorText(e, 'Failed to load') }); }
  }, [toast]);

  useEffect(() => { load({ ...applied, before: cursors.at(-1) }); }, [load, applied, cursors, revision]);

  const edit = (key: keyof AdminAuditFilters, value: string | number) => setDraft((d) => ({ ...d, [key]: value }));
  const apply = (e: FormEvent) => { e.preventDefault(); setCursors([]); setApplied({ ...draft }); };
  const reset = () => { setDraft(DEFAULT_FILTERS); setCursors([]); setApplied({ ...DEFAULT_FILTERS }); };

  const exportCsv = async () => {
    setIsExporting(true);
    try {
      await api.admin.auditCsv({ ...applied, before: cursors.at(-1) });
      toast({ kind: 'success', title: 'Export ready', body: 'audit.csv' });
    } catch (e: unknown) {
      toast({ kind: 'error', title: 'Export failed', body: errorText(e, 'Unknown error') });
    } finally {
      setIsExporting(false);
    }
  };

  const undo = async (row: AdminAuditRow) => {
    if (!window.confirm(`Undo this change?\n\n${row.action}: ${row.detail}`)) return;
    setUndoing(row.id);
    try {
      await api.admin.undo(row.id);
      toast({ kind: 'success', title: 'Change undone' });
      setRevision(value => value + 1);
    } catch (e: unknown) { toast({ kind: 'error', title: 'Not undone', body: errorText(e, 'Unknown error') }); }
    setUndoing(null);
  };

  const isFiltered = applied.actor !== '' || applied.action !== '' || applied.q !== '';
  return (
    <>
      <h2 className="admin-title">Audit log</h2>
      <HistoryStatus />
      <form className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }} onSubmit={apply}>
        <input className="admin-input" aria-label="Actor" placeholder="Actor (login)" value={draft.actor} onChange={(e) => edit('actor', e.target.value)} />
        <input className="admin-input" aria-label="Action" placeholder="Action" value={draft.action} onChange={(e) => edit('action', e.target.value)} />
        <input className="admin-input" aria-label="Search detail" placeholder="Search detail" value={draft.q} onChange={(e) => edit('q', e.target.value)} />
        <select className="admin-input" aria-label="Limit" value={draft.limit} onChange={(e) => edit('limit', Number(e.target.value))}>
          {LIMIT_OPTIONS.map((n) => <option key={n} value={n}>{n} / page</option>)}
        </select>
        <button type="submit" className="btn btn-gold btn-sm">Apply</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>Reset</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={isExporting || !rows?.length}>⤓ Export this page</button>
      </form>
      <div className="admin-card" style={{ padding: 0 }}>
        <table className="admin-table">
          <thead><tr><th>#</th><th>Actor</th><th>Action</th><th>Detail</th><th>Date</th><th>Undo</th></tr></thead>
          <tbody>
            {(rows ?? []).map((a) => <tr key={a.id}><td>{a.id}</td><td>{a.actor}</td><td>{a.action}</td><td className="muted">{a.detail}</td><td className="muted audit-date">{a.created_at}</td>
              <td>{a.undo === 'possible' && <button className="btn btn-ghost btn-sm" disabled={undoing !== null} aria-label={`Undo change ${a.id}`} onClick={() => void undo(a)}>Undo</button>}{a.undo === 'done' && <span className="muted">Undone</span>}</td></tr>)}
            {rows && !rows.length && (
              <tr><td colSpan={6}><div className="empty-state">{isFiltered ? 'No audit entries match these filters.' : 'No audit entries yet.'}</div></td></tr>
            )}
          </tbody>
        </table>
      </div>
      <LogPager cursors={cursors} lastId={rows?.at(-1)?.id} hasMore={hasMore} onCursors={setCursors} />
    </>
  );
}
