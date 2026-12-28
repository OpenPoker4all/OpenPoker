// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react';
import { api, SharedSeatPair } from '../../lib/api';
import type { NewCase } from '../../lib/admin-control-api';

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');
const time = (iso: string) => iso.slice(0, 16).replace('T', ' ');

/** Admin console, under "Player reports": accounts that sat together from one connection (server/shared-seats.js). */
export function AdminSharedSeats({ onCase }: { onCase: (body: NewCase) => void }) {
  const [pairs, setPairs] = useState<SharedSeatPair[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setPairs((await api.admin.sharedSeats()).pairs); setError(''); } catch (e: unknown) { setError(errorText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const reviewed = async (id: number) => {
    try { await api.admin.sharedSeatsReviewed(id); await load(); } catch (e: unknown) { setError(errorText(e)); }
  };

  return (
    <>
      <div className="between" style={{ margin: '24px 0 10px' }}>
        <h2 className="admin-title" style={{ margin: 0 }}>Same connection at one table</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>Refresh</button>
      </div>
      <p className="muted small">Accounts that sat together from one internet connection. Families, clubs and mobile networks share connections too, so check the hands before acting. A pair you marked as reviewed returns if they sit together again.</p>
      {error && <div className="own-notice err" role="alert">The list is not up to date: {error}</div>}
      <div className="admin-card" style={{ padding: 0 }}>
        <table className="admin-table">
          <thead><tr><th>Players</th><th>Chips</th><th>Browser</th><th>Minutes</th><th>Last table</th><th>Last seen (UTC)</th><th>Actions</th></tr></thead>
          <tbody>
            {(pairs ?? []).map((p) => (
              <tr key={p.id}>
                <td><b>{p.nick_a}</b> <span className="muted small">#{p.user_a}</span> · <b>{p.nick_b}</b> <span className="muted small">#{p.user_b}</span></td>
                <td>{p.cash_chips ? <span className="tag red">Cash Chips</span> : 'Play Money'}</td>
                <td>{p.same_browser ? 'Same' : 'Different'}</td><td>{p.minutes}</td>
                <td className="muted small">{p.last_table}</td><td className="muted">{time(p.last_seen)}</td>
                <td><button type="button" className="btn btn-ghost btn-sm" onClick={() => void reviewed(p.id)}>Mark reviewed</button> <button type="button" className="btn btn-ghost btn-sm" onClick={() => onCase({ title: `${p.nick_a} · ${p.nick_b}`, players: [p.user_a, p.user_b] })}>Open a case</button></td>
              </tr>
            ))}
            {pairs && !pairs.length && <tr><td colSpan={7}><div className="empty-state">Nothing to review.</div></td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
