import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../lib/api';
import { playName } from '../../lib/tournamentMoney';
import './flip-booking.css';
import { appLocale } from '../../lib/appLocale';

const STACK_CHOICES = [1, 2, 3, 4, 5];
const flightLetter = (flight: number) => String.fromCharCode(64 + flight);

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
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const carried = new Map<number, {id:number; nick:string; chips:number}>();
  for (const flight of flights) {
    for (const p of flight.qualifiedPlayers ?? []) {
      carried.set(p.id, {id:p.id, nick:p.nick, chips:(carried.get(p.id)?.chips ?? 0) + p.chips});
    }
  }
  const qualifiers = [...carried.values()].sort((a,b) => b.chips-a.chips || a.id-b.id);
  const unit = Number(event.buyin) + Number(event.fee); const total = unit * stacks * selected.length;
  const short = total > balance;
  const cap = Number(event.max_players) || 0;
  const toggle = (flight: number) => setSelected(s => s.includes(flight) ? s.filter(x => x !== flight) : [...s, flight]);
  const buyLabel = selected.length > 1 ? `Buy ${selected.length} flights` : 'Buy flight';
  return createPortal(<div className="flip-booking-backdrop" role="dialog" aria-modal="true" aria-label="Choose Flip flights" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="flip-booking">
      <header className="flip-booking-head">
        <span className="flip-booking-kicker">Flip &amp; Go</span>
        <h2>Choose your Flip flights</h2>
        <p className="flip-booking-event">{playName(event.name)}</p>
        <button type="button" className="flip-booking-close" aria-label="Close" onClick={onClose}>×</button>
      </header>

      <dl className="flip-booking-figures">
        <div><dt>Per stack</dt><dd>{unit.toLocaleString(appLocale())}</dd></div>
        <div><dt>Your balance</dt><dd className="flip-booking-balance">{Number(balance).toLocaleString(appLocale())}</dd></div>
      </dl>

      {unavailable && <p className="flip-booking-status" role="status">Could not load flights. Retrying…</p>}
      <div className="flip-booking-label">Flights</div>
      <div className="flip-booking-flights" role="group" aria-label="Flip flights">
        {!flights.length && !unavailable && <p className="flip-booking-status" role="status">Loading flights…</p>}
        {flights.map(f => {
          const players = f.summary?.players ?? 0;
          const booked = f.stacks > 0;
          const on = selected.includes(f.flight);
          const fill = cap > 0 ? Math.min(100, Math.round((players / cap) * 100)) : 0;
          return (
            <button key={f.flight} type="button" data-flight={flightLetter(f.flight)} className={'flip-flight' + (on ? ' on' : '') + (!f.open ? ' closed' : '') + (booked ? ' booked' : '')}
              disabled={!f.open || booked} aria-pressed={on} onClick={() => toggle(f.flight)}>
              <b>{flightLetter(f.flight)}</b>
              <span>{booked ? 'Booked' : f.open ? `${players}/${event.max_players}` : 'Closed'}</span>
              {f.open && !booked && <i style={{ width: fill + '%' }} aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      {qualifiers.length > 0 && <details className="flip-booking-qualifiers"><summary>Go qualifiers ({qualifiers.length})</summary>
        <table aria-label="Combined qualifying stacks"><thead><tr><th>Player</th><th>Carried chips</th></tr></thead>
          <tbody>{qualifiers.map(p => <tr key={p.id}><td>{p.nick}</td><td>{p.chips.toLocaleString(appLocale())}</td></tr>)}</tbody>
        </table></details>}

      <div className="flip-booking-label">Stacks per flight</div>
      <div className="flip-booking-stacks" role="group" aria-label="Stacks">
        {STACK_CHOICES.map(n => <button key={n} type="button" aria-pressed={stacks === n} className={stacks === n ? 'on' : ''} onClick={() => setStacks(n)}>{n}</button>)}
      </div>

      <div className={'flip-booking-total' + (short ? ' short' : '')}>
        <span>Total{selected.length > 0 ? ` · ${selected.length} flight${selected.length > 1 ? 's' : ''} × ${stacks} stack${stacks > 1 ? 's' : ''}` : ''}</span>
        <b>{total.toLocaleString(appLocale())} <small>Play Money</small></b>
      </div>
      {short && <p className="flip-booking-status warn" role="status">Not enough Play Money for this selection.</p>}

      <div className="flip-booking-actions">
        <button type="button" className="flip-booking-cancel" onClick={onClose}>Cancel</button>
        <button type="button" className="flip-booking-buy" disabled={busy || !selected.length || short} onClick={() => onBuy(selected.length === 1 ? selected[0] : selected, stacks)}>{selected.length ? buyLabel : 'Pick a flight'}</button>
      </div>
    </section>
  </div>, document.body);
}
