// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react';
import { api, type AdminControl } from '../../lib/api';
import { appLocale } from '../../lib/appLocale';

const count = (value: number) => value.toLocaleString(appLocale());

/** Whether the second copy of the history is being written and unchanged, and how much was created today. */
export function HistoryStatus() {
  const [control, setControl] = useState<AdminControl | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (verify: boolean) => {
    setBusy(true);
    try { setControl(await api.admin.control(verify)); setError(''); }
    catch (e: unknown) { setError(e instanceof Error ? e.message : 'Try again.'); }
    setBusy(false);
  }, []);
  useEffect(() => { void load(false); }, [load]);

  if (!control) return <p className="muted small" role={error ? 'alert' : undefined}>{error && `The history status could not be loaded: ${error}`}</p>;
  const { history, limits } = control;
  const { check } = history;
  return (
    <div className="admin-card history-status">
      <div>
        <strong>{history.writing ? 'Second copy is up to date' : 'Second copy cannot be written'}</strong>
        <p className="muted small">{history.writing
          ? `${count(history.records)} records are also kept outside the database, so restoring a backup does not remove them.`
          : 'Check the free space on the server. Changes are still recorded in the database.'}</p>
        <p className="small" role="status">
          {check?.ok && `Checked ${count(check.records)} records: none were changed or removed.`}
          {check && !check.ok && <span className="history-problems">Problems found: {check.problems.join('. ')}.</span>}
        </p>
      </div>
      <div>
        <strong>{count(limits.issuedTodayChips)} of {count(limits.dailyChips)} chips created or promised today</strong>
        <p className="muted small">All administrators share this limit. It also counts guarantees, mission rewards once for each signed-in player, and sign-up money once for each account opened in the last 30 days. More than {count(limits.confirmAboveChips)} at once needs your password.</p>
      </div>
      <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void load(true)}>{busy ? 'Checking…' : 'Check history'}</button>
      {error && <p className="history-problems small" role="alert">{error}</p>}
    </div>
  );
}
