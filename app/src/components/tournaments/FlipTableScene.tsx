import {useEffect,useState} from 'react';
import {flipDealtCards,flipRunoutProgress,type FlipRunoutTiming} from '../../lib/flipRunout';
import {flipBonusMultiplier} from '../../../server/flip-bonus.js';
import {PlayingCard} from '../Card';
import './flip-table-scene.css';
import { appLocale } from '../../lib/appLocale';
type Card={r:string;s:string};
type Player={id:number;seat:number;nick:string;stack:number;state:string;bonus:number;cards:Card[]};
type Showdown=FlipRunoutTiming & {round:number;pot:number;posting?:{button:number};hands:{id:number;cards:string[]}[];boards:{cards:string[];awards:{id:number;amount:number}[]}[];returns?:{id:number;amount:number}[]};
export type FlipPosting={button:number;level:number;sb:number;bb:number;ante:number;smallBlindSeat:number;bigBlindSeat:number;postedPot:number;players:{seat:number;posted:number;behind:number;ante:number;blind:number}[]};
export function FlipTableScene({table}:{table:{state:string;players:Player[];showdown:Showdown|null;posting?:FlipPosting;deadline?:string;discardOpensAt?:string|null}}){
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),250);return()=>window.clearInterval(timer);},[]);
 const posting=table.state==='discard'?table.posting:undefined;
 const settled=table.state!=='discard'?table.showdown:null;
 const progress=flipRunoutProgress(settled||{},settled?.boards.length||0,now);
 // Anchor the reveal to the saved deal, including when a player reconnects.
 const elapsed=table.discardOpensAt ? now-Date.parse(table.discardOpensAt) : Infinity;
 const visibleCards=flipDealtCards(elapsed,Date.parse(table.deadline||'')-now,globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
 const clearing=table.state==='showdown'&&progress.clear;
 const awards=new Map<number,number>();
 if(settled)for(const board of settled.boards)for(const award of board.awards)awards.set(award.id,(awards.get(award.id)||0)+award.amount);
 const seats=table.players.some(p=>p.seat===8)?9:8;
 return <section data-seats={seats} className="flip-table-scene" aria-label="Flip table view">
  <div className="flip-scene-felt" aria-hidden="true"/>
  <div className="flip-scene-brand" aria-hidden="true">OpenPlayers<span>FLIP STAGE</span></div>
  <div aria-label="Flip seats">{Array.from({length:seats},(_,seat)=>{
   const p=table.players.find(p=>p.seat===seat);
   if(!p)return <div key={seat} className={'flip-scene-seat vacant place-'+seat} aria-label={'Empty seat '+(seat+1)}><span>{seat+1}</span></div>;
   const post=posting?.players.find(post=>post.seat===seat);
   const won=awards.get(p.id)||0;
   const returned=settled?.returns?.filter(r=>r.id===p.id).reduce((n,r)=>n+r.amount,0)||0;
   const showingAwards=!!settled&&!clearing&&progress.awards;
   const participated=!!settled?.hands.some(h=>h.id===p.id);
   const state=participated&&!progress.awards?'all-in':p.state;
   const cards=clearing?[]:table.state==='discard'?p.cards.slice(0,visibleCards).map(c=>c.r+c.s):settled?.hands.find(h=>h.id===p.id)?.cards||[];
   return <div key={seat} className={'flip-scene-seat place-'+seat+' '+state+(showingAwards&&won>0?' winner':'')} aria-label={'Seat '+(seat+1)+' · '+p.nick}>
    {!settled&&p.bonus>0&&elapsed>=1000&&elapsed<3500&&<strong className="flip-scene-bonus">Bonus ×{flipBonusMultiplier(p.cards.map(c=>({v:'23456789TJQKA'.indexOf(c.r)+2,s:c.s})))} · +{p.bonus.toLocaleString(appLocale())}</strong>}
    {table.state==='discard'&&p.bonus>0&&elapsed>=3600&&elapsed<4300&&<strong className="flip-scene-credit" style={{opacity:Math.min(1,(4300-elapsed)/200)}}>+{p.bonus.toLocaleString(appLocale())}</strong>}
    {posting&&p.state==='active'&&<small className="flip-scene-position" aria-label={'Seat '+(seat+1)+' position'}>{posting.button===seat?'D · ':''}{posting.smallBlindSeat===seat?'SB':posting.bigBlindSeat===seat?'BB':''}</small>}
    {!clearing&&settled?.posting?.button===seat&&<small className="flip-scene-position" aria-label={'Seat '+(seat+1)+' position'}>D</small>}
    <div className="flip-scene-cards">{cards.map((c,i)=><span key={i} className="flip-scene-card"><PlayingCard card={c} size="mini"/></span>)}</div>
    <div className="flip-scene-plate"><strong title={p.nick}>{p.nick}</strong><span>{(settled&&!progress.awards?returned:Math.max(0,(post?.behind??p.stack)-(table.state==='discard'&&elapsed<3500?p.bonus:0))).toLocaleString(appLocale())}</span>{post&&<small className="flip-scene-posted">Posted {post.posted.toLocaleString(appLocale())}</small>}{participated&&!progress.awards&&<small>ALL-IN</small>}{showingAwards&&won>0&&<small className="flip-scene-win" aria-label={p.nick+' won '+won.toLocaleString(appLocale())}>WIN +{won.toLocaleString(appLocale())}</small>}{showingAwards&&returned>0&&<small>Returned {returned.toLocaleString(appLocale())}</small>}{p.state==='qualified'&&(!settled||progress.awards)&&<small>QUALIFIED</small>}</div>
   </div>;
  })}</div>
  <div className="flip-scene-center">{clearing?<p className="flip-scene-phase" role="status">Next hand</p>:settled?<><div className="flip-scene-pot">{progress.awards?'Settled pot':'All-in pot'}<strong>{settled.pot.toLocaleString(appLocale())}</strong></div>{settled.boards.map((b,i)=><div className="flip-scene-board" key={i} aria-label={'Settled board '+(i+1)}><small>Board {i+1}</small><div>{b.cards.map((c,j)=><PlayingCard key={j} card={j<progress.cards[i]?c:'??'} size="mini"/>)}</div></div>)}<p className="flip-scene-runout-status" role="status">{progress.awards?'Hand settled':'Running the boards…'}</p></>:<div>{posting&&<><div className="flip-scene-pot" aria-label="Posted Flip pot">Pot<strong>{posting.postedPot.toLocaleString(appLocale())}</strong></div><small className="flip-scene-blinds">Level {posting.level}<br/>{posting.sb.toLocaleString(appLocale())} / {posting.bb.toLocaleString(appLocale())}<br/>Ante {posting.ante.toLocaleString(appLocale())}</small></>}<p className="flip-scene-phase">Three cards.<br/>One discard.<span>{table.deadline?`${Math.max(0,Math.ceil((Date.parse(table.deadline)-now)/1000))}s to discard`:'Waiting for showdown'}</span></p></div>}</div>
 </section>;
}
