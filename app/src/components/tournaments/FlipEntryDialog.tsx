import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import {countryFlag} from '../../lib/rushPools';
import { playName } from '../../lib/tournamentMoney';
import './flip-entry.css';
import { appLocale } from '../../lib/appLocale';

type Flight = Awaited<ReturnType<typeof api.flipFlights>>['flights'][number];

export function FlipEntryDialog({ event, balance, busy, onBuy, onClose }: {
  event: { id: string; name: string; buyin: number; fee: number };
  balance: number; busy: boolean; onBuy: (flight: number | number[], stacks: number) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const price = event.buyin + event.fee;
  const [stacks, setStacks] = useState(5);
  const [allFlights, setAllFlights] = useState(false);
  const [flights, setFlights] = useState<Flight[] | null>(null);
  const [selected, select] = useState<number | null>(null);
  const [error, setError] = useState('');
  const available = flights?.filter(f => f.open && !f.stacks) ?? [];
  const selectedFlight=flights?.find(f=>f.flight===selected);
  const carried = new Map<number, Flight['qualifiedPlayers'][number]>();
  for (const flight of flights ?? []) {
    for (const player of flight.qualifiedPlayers) {
      carried.set(player.id, {...player, chips: (carried.get(player.id)?.chips ?? 0) + player.chips});
    }
  }
  const goField = [...carried.values()].sort((a,b) => b.chips-a.chips || a.id-b.id);
  const count = allFlights ? available.length : selectedFlight?.open && !selectedFlight.stacks ? 1 : 0;
  const total = stacks * price * count;
  const max = price > 0 && count > 0 ? Math.min(5, Math.floor(balance / (price * count))) : 0;
  useEffect(() => { if (flights && count > 0) setStacks(current => Math.max(1, Math.min(current, max))); }, [max, flights, count]);
  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    async function load() {
      try {
        const result = await api.flipFlights(event.id,new URLSearchParams(location.hash.split('?')[1]).get('invite')??undefined);
        if (!active) return;
        setFlights(result.flights);
        select(prev => result.flights.some(f => f.flight === prev) ? prev : result.flights.find(f => f.open && !f.stacks)?.flight ?? result.flights[0]?.flight ?? null);
        setError('');
      } catch (e) { if (active) setError(e instanceof Error ? e.message : 'Could not load flights'); }
    }
    void load(); const timer = window.setInterval(load, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [event.id]);
  return <dialog ref={dialog} className="flip-entry-dialog" aria-labelledby="flip-entry-title" onCancel={onClose}>
    <h2 id="flip-entry-title">{playName(event.name)}</h2>
    <p>Enter once per flight. If you qualify more than once, your winning stacks are added together for the Go Stage.</p>
    {error && <p role="alert">{error}</p>}
    {flights && <p><label><input type="checkbox" checked={allFlights} disabled={busy} onChange={e => setAllFlights(e.target.checked)} /> All open flights ({available.length})</label></p>}
    {!flights ? <p>Loading flights…</p> : <label>Flight <select disabled={allFlights || busy} value={selected ?? ''} onChange={e => select(Number(e.target.value))}>
      {selected === null && <option value="">No available flight</option>}
      {flights.map(f => <option key={f.flight} value={f.flight}>Flight {String.fromCharCode(64+f.flight)} · {new Date(f.closesAt).toLocaleTimeString(appLocale(), {hour:'2-digit',minute:'2-digit'})}{f.stacks ? ' · entered (' + f.stacks + ' stacks)' : f.open ? '' : ' · '+f.phase}</option>)}
    </select></label>}
    {!allFlights && selectedFlight && <section aria-label="Flight statistics" className="flip-flight-summary">
      <h3>Flight {String.fromCharCode(64+selectedFlight.flight)} · {selectedFlight.phase}</h3>
      <dl><dt>Players</dt><dd>{selectedFlight.summary.players.toLocaleString(appLocale())}</dd><dt>Stack purchases</dt><dd>{selectedFlight.summary.stackPurchases.toLocaleString(appLocale())}</dd><dt>Players remaining</dt><dd>{selectedFlight.summary.playersLeft.toLocaleString(appLocale())}</dd>
        {selectedFlight.summary.stacks && <><dt>Largest stack</dt><dd>{selectedFlight.summary.stacks.largest.toLocaleString(appLocale())}</dd><dt>Average stack</dt><dd>{selectedFlight.summary.stacks.average.toLocaleString(appLocale())}</dd><dt>Smallest stack</dt><dd>{selectedFlight.summary.stacks.smallest.toLocaleString(appLocale())}</dd><dt>Total tournament chips</dt><dd>{selectedFlight.summary.stacks.total.toLocaleString(appLocale())}</dd></>}
        <dt>Go qualifiers</dt><dd>{selectedFlight.summary.qualifiers.toLocaleString(appLocale())}</dd><dt>Qualifying chips</dt><dd>{selectedFlight.summary.qualifyingChips.toLocaleString(appLocale())}</dd></dl>
      {!!selectedFlight.stacks && <p>You entered with {selectedFlight.stacks} starting stacks.</p>}
      {selectedFlight.qualifiedPlayers.length>0 && <><table className="flip-qualifier-list" aria-label="Go qualifiers"><caption>Qualified players</caption><thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Carried chips</th></tr></thead><tbody>{selectedFlight.qualifiedPlayers.map(p=><tr key={p.id}><td>{p.rank}</td><td><span aria-label={p.country||'Country unavailable'}>{countryFlag(p.country)}</span> {p.nick}</td><td>{p.chips.toLocaleString(appLocale())}</td></tr>)}</tbody></table><p>These tournament chips combine with qualifying stacks from your other flights for the Go Stage.</p></>}
    </section>}
    {goField.length > 0 && <details><summary>Go Stage · {goField.length} qualified players</summary>
      <table className="flip-qualifier-list"><caption>Starting stacks from all flights</caption>
        <thead><tr><th scope="col">#</th><th scope="col">Player</th><th scope="col">Carried chips</th></tr></thead>
        <tbody>{goField.map((p,i)=><tr key={p.id}><td>{i+1}</td><td><span aria-label={p.country || 'Country unavailable'}>{countryFlag(p.country)}</span> {p.nick}</td><td>{p.chips.toLocaleString(appLocale())}</td></tr>)}</tbody>
      </table></details>}
    {allFlights && <p>Flights {available.map(f => String.fromCharCode(64 + f.flight)).join(', ') || '—'} · The same stack purchase applies to each flight.</p>}
    {count>0 && <><p><label>Starting stacks <select disabled={busy} value={stacks} onChange={e => setStacks(Number(e.target.value))}>{[1,2,3,4,5].map(n => <option key={n} disabled={n > max}>{n}</option>)}</select></label></p>
    <p>{(stacks * 1000).toLocaleString(appLocale())} tournament chips per flight · {price.toLocaleString(appLocale())} Play Money per stack. Balance: {balance.toLocaleString(appLocale())}.</p></>}
    {count>0 && max===0 && <p role="status">Not enough Play Money for this entry. <a href="#/cashier" onClick={onClose}>Add free Play Money</a></p>}
    <div className="flip-entry-actions"><button disabled={!!error || busy || count === 0 || stacks > max} onClick={() => selected !== null && onBuy(allFlights ? available.map(f => f.flight) : selected, stacks)}>{count>0?<>Enter {count} {count === 1 ? 'flight' : 'flights'} for {total.toLocaleString(appLocale())} Play Money</>:!allFlights && selectedFlight?.stacks?'Already entered':!allFlights && selectedFlight?'Registration closed':'No open flights'}</button>
    <button onClick={onClose} disabled={busy}>Close</button></div>
  </dialog>;
}
