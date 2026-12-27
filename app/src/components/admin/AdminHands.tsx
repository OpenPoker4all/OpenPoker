// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { api, type AdminHandFilters, type AdminHandsPage } from '../../lib/api';
import { useApp } from '../../lib/store';
import { playMoney } from '../../lib/tournamentMoney';
import { LogPager } from './Pager';

const PAGE_SIZE = 50;
const EMPTY: AdminHandFilters = Object.freeze({ player: '', table: '', tournament: '', game: '', from: '', to: '', minPot: '' });
const FIELDS: { key: keyof AdminHandFilters; label: string; type?: string }[] = [
  { key: 'player', label: 'Player: nick, login or #ID' }, { key: 'table', label: 'Table name or ID' }, { key: 'tournament', label: 'Tournament ID' },
  { key: 'minPot', label: 'Smallest pot (cents)', type: 'number' }, { key: 'from', label: 'From (UTC)', type: 'date' }, { key: 'to', label: 'To (UTC)', type: 'date' },
];
const GAMES = ['holdem', 'omaha', 'omaha5', 'shortdeck', 'rush', 'rushplo', 'aof'];
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');

/** Admin console "Hands": find any recorded hand, then open its evidence. The list never shows private cards. */
export function AdminHands({ onHand }: { onHand: (hand: unknown) => void }) {
  const { toast } = useApp();
  const [draft, setDraft] = useState<AdminHandFilters>(EMPTY);
  const [applied, setApplied] = useState<AdminHandFilters>(EMPTY);
  const [cursors, setCursors] = useState<number[]>([]);
  const [page, setPage] = useState<AdminHandsPage | null>(null);
  const [error, setError] = useState('');
  const [handId, setHandId] = useState('');
  const latest = useRef(0); // Only the newest search may fill the page.

  const load = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await api.admin.hands({ ...applied, before: cursors.at(-1), limit: PAGE_SIZE });
      if (turn === latest.current) { setPage(next); setError(''); }
    } catch (e: unknown) { if (turn === latest.current) { setPage(null); setError(errorText(e)); } }
  }, [applied, cursors]);
  useEffect(() => { void load(); }, [load]);

  const search = (filters: AdminHandFilters) => { setDraft(filters); setApplied(filters); setCursors([]); };
  const submit = (e: FormEvent) => { e.preventDefault(); search({ ...draft }); };
  const open = async (id: string) => {
    try { onHand((await api.admin.hand(id)).hand); }
    catch (e: unknown) { toast({ kind: 'error', title: 'Hand unavailable', body: errorText(e) }); }
  };

  return (
    <>
      <h2 className="admin-title">Hands</h2>
      <form className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }} onSubmit={submit}>
        {FIELDS.map(({ key, label, type }) => (
          <label key={key} className="small muted">{label}<br />
            <input className="admin-input" type={type ?? 'text'} min={type === 'number' ? 1 : undefined} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
          </label>
        ))}
        <label className="small muted">Game<br />
          <select className="admin-input" value={draft.game} onChange={(e) => setDraft({ ...draft, game: e.target.value })}>
            <option value="">All games</option>{GAMES.map((game) => <option key={game} value={game}>{game}</option>)}
          </select>
        </label>
        <button type="submit" className="btn btn-gold btn-sm">Search</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => search(EMPTY)}>Reset</button>
      </form>
      <form className="row" style={{ gap: 6, marginBottom: 10 }} onSubmit={(e) => { e.preventDefault(); if (handId.trim()) void open(handId.trim()); }}>
        <input className="admin-input" aria-label="Exact hand ID" placeholder="Exact hand ID" value={handId} onChange={(e) => setHandId(e.target.value)} />
        <button type="submit" className="btn btn-ghost btn-sm">Open hand</button>
        <span className="muted small">Opening a hand shows private cards and is recorded in the audit log.</span>
      </form>
      {error && <div className="own-notice err" role="alert">Hands could not be loaded: {error}</div>}
      {!!page?.olderHandsWaiting && applied.player && <div className="admin-note" role="status">Older hands are still being indexed by player. Until that ends, the oldest hands of this player may be missing here.</div>}
      {page?.player && <p className="muted small">Hands of {page.player.nick} ({page.player.login}, #{page.player.id})</p>}
      <div className="admin-card" style={{ padding: 0, overflowX: 'auto' }}>
        <table className="admin-table">
          <thead><tr><th>Date (UTC)</th><th>Table</th><th>Game</th><th>Players</th><th>Board</th><th>Pot</th><th>Hand</th></tr></thead>
          <tbody>
            {(page?.hands ?? []).map((h) => (
              <tr key={h.id}>
                <td className="muted">{h.created_at?.slice(0, 19)}</td>
                <td>{h.table_name}{h.tournament_id && <div className="muted small">{h.tournament_id}</div>}</td>
                <td>{h.game}</td>
                <td className="small">{h.players.map((p, i) => <span key={i}>{i > 0 && ', '}{p.win > 0 ? <b>{p.nick}</b> : p.nick}{p.isBot && <span className="muted"> (bot)</span>}</span>)}</td>
                <td className="muted">{h.board || '—'}</td>
                <td>{playMoney(h.pot)}</td>
                <td>{h.hand_id ? <button type="button" className="btn btn-ghost btn-sm" aria-label={`Open hand ${h.hand_id}`} onClick={() => void open(h.hand_id!)}>Open</button> : '—'}</td>
              </tr>
            ))}
            {page && !page.hands.length && <tr><td colSpan={7}><div className="empty-state">{applied.player && !page.player ? 'No account has that nick, login or ID.' : 'No hands match.'}</div></td></tr>}
          </tbody>
        </table>
      </div>
      <LogPager cursors={cursors} lastId={page?.hands.at(-1)?.id} hasMore={!!page?.hasMore} onCursors={setCursors} />
    </>
  );
}
