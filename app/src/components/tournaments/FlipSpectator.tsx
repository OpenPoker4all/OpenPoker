import {FlipTableScene} from './FlipTableScene';
import {useEffect,useState} from 'react';
const card=(c:string)=>c[0]+({'s':'♠','h':'♥','d':'♦','c':'♣'}[c[1]]??c[1]);
export function FlipSpectator({event,onClose,onGo}:{event:{id:string;name:string;session?:string};onClose:()=>void;onGo:()=>void}){
 const [view,setView]=useState<any>(null),[session,setSession]=useState(event.session||''),[error,setError]=useState(''),[go,setGo]=useState(false);
 useEffect(()=>{let active=true,timer:number;const poll=async()=>{try{
  const token=localStorage.getItem('ggpoker.token');
  const r=await fetch(`/api/tournaments/${encodeURIComponent(event.id)}/watch${session?'?session='+encodeURIComponent(session):''}`,{headers:{authorization:`Bearer ${token}`}}).then(r=>r.json());
  if(!active)return;if(r.error)throw Error(r.error);setError('');if(r.flip){setView(r.flip);}else setGo(true);
 }catch(e){if(active)setError(e instanceof Error?e.message:'Unable to load this table');}finally{if(active)timer=window.setTimeout(poll,1000);}};void poll();return()=>{active=false;window.clearTimeout(timer);};},[event.id,session]);
 const table=view?.table,name=(id:number)=>table?.players.find((p:any)=>p.id===id)?.nick??`Player ${id}`;
 return <div role="dialog" aria-modal="true" aria-label="Watch Flip Stage" className="modal-backdrop"><section className="modal-card flip-stage-card flip-spectator-card"><header className="flip-spectator-header"><h2>{event.name}</h2><button type="button" onClick={onClose} aria-label="Close Flip table">×</button></header><p>Watching Flip Stage</p>{view && !go && !view.tables.some((t:any)=>t.players>0) && <p role="status">Between flights · waiting for the next table</p>}
 {error&&<p role="alert">{error}</p>}{!view&&!error&&<p role="status">Loading Flip tables…</p>}
 {view&&<label>Table <select aria-label="Flip table" value={session||table?.session||''} onChange={e=>setSession(e.target.value)}>{view.tables.map((t:any)=><option key={t.session} value={t.session}>Flight {String.fromCharCode(64+t.flight)} · Table {t.table_no} · {t.players} playing</option>)}</select></label>}
 {table&&<><p role="status">{table.state==='discard'?'Choosing discards':table.state==='finalized'?'Flight table completed':table.state}</p><FlipTableScene table={table}/><details className="flip-player-details"><summary>Player details</summary><section aria-label="Flip table players">{table.players.map((p:any)=><p key={p.id}><strong>Seat {p.seat+1} · {p.nick}</strong> · {p.stack.toLocaleString()} chips{p.bonus>0&&<strong> · Flip Bonus +{p.bonus.toLocaleString()}</strong>} · {p.state}{p.cards.length>0&&<span> · {p.cards.map((c:any)=>card(c.r+c.s)).join(' · ')}</span>}</p>)}</section></details>
 {table.showdown&&<details aria-label="Last Flip showdown"><summary>Hand history</summary><h3>Hand {table.showdown.round} · {table.showdown.pot.toLocaleString()} chips</h3>{table.showdown.hands.map((p:any)=><p key={p.id}>{name(p.id)} · Kept hand: {p.cards.map(card).join(' · ')}</p>)}{table.showdown.boards.map((b:any,i:number)=><div key={i}><strong>Board {i+1}</strong>: {b.cards.map(card).join(' · ')}<p>{b.awards.map((a:any)=>`${name(a.id)} won ${a.amount.toLocaleString()}`).join('; ')}</p></div>)}{table.showdown.returns.map((a:any,i:number)=><p key={i}>{name(a.id)}: {a.amount.toLocaleString()} uncalled chips returned</p>)}</details>}</>}
 {view&&!table&&<p>No Flip table is available yet.</p>}{go&&<button className="btn btn-primary" onClick={onGo}>Watch Go Stage</button>}<button className="btn btn-ghost" onClick={onClose}>Close</button></section></div>;
}
