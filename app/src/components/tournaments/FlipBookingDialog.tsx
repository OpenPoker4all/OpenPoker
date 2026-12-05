import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';

/** Public Flip & Go booking: pick open flights, a stack count, and see each Go qualifier's combined chips. */
export function FlipBookingDialog({ event, balance, busy, onBuy, onClose }: { event: any; balance: number; busy: boolean; onBuy: (flight: number | number[], stacks: number) => void; onClose: () => void }) {
  const [flights, setFlights] = useState<any[]>([]); const [selected, setSelected] = useState<number[]>([]); const [stacks, setStacks] = useState(1);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    setFlights([]); setSelected([]);
    async function refresh() {
      try {
        const { flights: latest } = await api.flipFlights(event.id);
        if (!active) return;
        setFlights(latest); setUnavailable(false);
        setSelected(previous => previous.every(id => latest.some(f => f.flight === id && f.open && !f.stacks)) ? previous : []);
      } catch {
        if (active) { setUnavailable(true); setSelected([]); setFlights([]); }
      } finally {
        if (active) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [event.id]);
  const carried = new Map<number, {id:number; nick:string; chips:number}>();
  for (const flight of flights) {
    for (const p of flight.qualifiedPlayers ?? []) {
      carried.set(p.id, {id:p.id, nick:p.nick, chips:(carried.get(p.id)?.chips ?? 0) + p.chips});
    }
  }
  const qualifiers = [...carried.values()].sort((a,b) => b.chips-a.chips || a.id-b.id);
  const unit = Number(event.buyin) + Number(event.fee); const total = unit * stacks * selected.length;
  return createPortal(<div className="modal-backdrop flip-entry-backdrop" role="dialog" aria-modal="true" aria-label="Choose Flip flights"><section className="modal-card">
    <h2>Choose your Flip flights</h2><p>{unit.toLocaleString()} Play Money per stack · balance {Number(balance).toLocaleString()}</p>
    {unavailable && <p role="status">Could not load flights. Retrying…</p>}
    <div role="group" aria-label="Flip flights">{flights.map(f => <button key={f.flight} type="button" disabled={!f.open || f.stacks > 0} aria-pressed={selected.includes(f.flight)} onClick={() => setSelected(s => s.includes(f.flight) ? s.filter(x => x !== f.flight) : [...s, f.flight])}>{String.fromCharCode(64 + f.flight)}{f.open ? ` · ${f.summary?.players ?? 0}/${event.max_players}` : ' · Closed'}</button>)}</div>
    {qualifiers.length > 0 && <details><summary>Go qualifiers ({qualifiers.length})</summary>
      <table aria-label="Combined qualifying stacks"><thead><tr><th>Player</th><th>Carried chips</th></tr></thead>
        <tbody>{qualifiers.map(p => <tr key={p.id}><td>{p.nick}</td><td>{p.chips.toLocaleString()}</td></tr>)}</tbody>
      </table></details>}
    <label>Stacks <select value={stacks} onChange={e => setStacks(Number(e.target.value))}>{[1,2,3,4,5].map(n => <option key={n}>{n}</option>)}</select></label><p>Total: {total.toLocaleString()} Play Money</p>
    <button type="button" disabled={busy || !selected.length || total > balance} onClick={() => onBuy(selected.length === 1 ? selected[0] : selected, stacks)}>Buy selected</button><button type="button" onClick={onClose}>Cancel</button>
  </section></div>,document.body);
}
