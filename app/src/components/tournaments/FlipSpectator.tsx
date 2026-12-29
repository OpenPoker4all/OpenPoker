import { FlightClock } from './FlightClock';
import {api} from '../../lib/api';
import {FlipTableScene} from './FlipTableScene';
import {useEffect,useState} from 'react';
import { appLocale } from '../../lib/appLocale';
import { playName } from '../../lib/tournamentMoney';
const card=(c:string)=>c[0]+({'s':'♠','h':'♥','d':'♦','c':'♣'}[c[1]]??c[1]);
export function FlipSpectator({event,onClose,onGo,onChooseFlights}:{event:{id:string;name:string;session?:string;go_starts_at?:number};onClose:()=>void;onGo:()=>void;onChooseFlights:()=>void}){
 const [view,setView]=useState<any>(null),[session,setSession]=useState(event.session||''),[error,setError]=useState(''),[go,setGo]=useState(false);
 useEffect(()=>{let active=true,timer:number;const poll=async()=>{try{
  const token=localStorage.getItem('ggpoker.token');
  const r=await fetch(`/api/tournaments/${encodeURIComponent(event.id)}/watch${session?'?session='+encodeURIComponent(session):''}`,{headers:{authorization:`Bearer ${token}`}}).then(r=>r.json());
  if(!active)return;if(r.error)throw Error(r.error);setError('');if(r.flip)setView(r.flip);else setGo(true);
 }catch(e){if(active)setError(e instanceof Error?e.message:'Unable to load this table');}finally{if(active)timer=window.setTimeout(poll,1000);}};void poll();return()=>{active=false;window.clearTimeout(timer);};},[event.id,session]);
 const table=view?.table,name=(id:number)=>table?.players.find((p:any)=>p.id===id)?.nick??`Player ${id}`;
 const waiting=!!view&&!table&&!go;
 const [goAt,setGoAt]=useState(event.go_starts_at);
 const [flights,setFlights]=useState<Awaited<ReturnType<typeof api.flipFlights>>['flights']>([]);
 useEffect(()=>{
   if(!waiting)return;
   let active=true;
   const refresh=async()=>{try{
     const result=await api.flipFlights(event.id,new URLSearchParams(location.hash.split('?')[1]).get('invite')??undefined);
     if(active){setFlights(result.legacy ? [] : result.flights);setGoAt(result.goAt === undefined ? event.go_starts_at : result.goAt ?? undefined);}
   }catch{if(active)setFlights([]);}};
   void refresh();const timer=window.setInterval(refresh,5000);
   return ()=>{active=false;window.clearInterval(timer);};
 },[waiting,event.id,event.go_starts_at]);
 const upcoming=flights.filter(f=>f.phase==='registering'&&f.closesAt>Date.now()).sort((a,b)=>a.closesAt-b.closesAt);
 return <div role="dialog" aria-modal="true" aria-label="Watch Flip Stage" className="modal-backdrop"><section className="modal-card flip-stage-card flip-spectator-card"><header className="flip-spectator-header"><h2>{playName(event.name)}</h2><button type="button" onClick={onClose} aria-label="Close Flip table">×</button></header><p>Watching Flip Stage</p>
 {error&&<p role="alert">{error}</p>}{!view&&!error&&<p role="status">Loading Flip tables…</p>}
 {!!view?.tables?.length&&<label>Table <select aria-label="Flip table" value={session||table?.session||''} onChange={e=>setSession(e.target.value)}>{view.tables.map((t:any)=><option key={t.session} value={t.session}>Flight {String.fromCharCode(64+t.flight)} · Table {t.table_no} · {t.players} playing</option>)}</select></label>}
 {table&&<><p role="status">{table.state==='discard'?'Choosing discards':table.state==='finalized'?'Flight table completed':table.state}</p><FlipTableScene table={table}/><details className="flip-player-details"><summary>Player details</summary><section aria-label="Flip table players">{table.players.map((p:any)=><p key={p.id}><strong>Seat {p.seat+1} · {p.nick}</strong> · {p.stack.toLocaleString(appLocale())} chips{p.bonus>0&&<strong> · Flip Bonus +{p.bonus.toLocaleString(appLocale())}</strong>} · {p.state}{p.cards.length>0&&<span> · {p.cards.map((c:any)=>card(c.r+c.s)).join(' · ')}</span>}</p>)}</section></details>
 {table.showdown&&<details aria-label="Last Flip showdown"><summary>Hand history</summary><h3>Hand {table.showdown.round} · {table.showdown.pot.toLocaleString(appLocale())} chips</h3>{table.showdown.hands.map((p:any)=><p key={p.id}>{name(p.id)} · Kept hand: {p.cards.map(card).join(' · ')}</p>)}{table.showdown.boards.map((b:any,i:number)=><div key={i}><strong>Board {i+1}</strong>: {b.cards.map(card).join(' · ')}<p>{b.awards.map((a:any)=>`${name(a.id)} won ${a.amount.toLocaleString(appLocale())}`).join('; ')}</p></div>)}{table.showdown.returns.map((a:any,i:number)=><p key={i}>{name(a.id)}: {a.amount.toLocaleString(appLocale())} uncalled chips returned</p>)}</details>}</>}
 {waiting&&<section aria-label="Between flights"><p>Between flights · Waiting for the next table</p><FlightClock flights={upcoming} goAt={goAt} />{upcoming[0]&&<p>Next: Flight {String.fromCharCode(64+upcoming[0].flight)} · Registration closes at <time dateTime={new Date(upcoming[0].closesAt).toISOString()}>{new Date(upcoming[0].closesAt).toLocaleTimeString(appLocale(), {hour:'2-digit',minute:'2-digit'})}</time></p>}{upcoming.some(f=>f.open&&!f.stacks)&&<button className="btn btn-primary" onClick={onChooseFlights}>Choose flights</button>}</section>}{go&&<button className="btn btn-primary" onClick={onGo}>Watch Go Stage</button>}<button className="btn btn-ghost" onClick={onClose}>Close</button></section></div>;
}
