import {useEffect,useState,type CSSProperties} from 'react';
import './bounty-reveal.css';
/** How long the sealed chest or envelope shows: the key slides in and turns in this time. */
const SEALED_MS=1000;
/** Firework bursts for a big Mystery prize: where each goes off, its colour and when. */
const FIREWORKS=[{x:'18%',y:'22%',color:'#ffd25a',delay:'0ms'},{x:'80%',y:'18%',color:'#ff7ab6',delay:'180ms'},{x:'50%',y:'8%',color:'#7ad7ff',delay:'360ms'},{x:'28%',y:'40%',color:'#9dff7a',delay:'560ms'},{x:'72%',y:'42%',color:'#ffb05a',delay:'740ms'}];
export type BountyAward={id:number;winnerNick:string;bustedNick:string;amount:number;valueLabel:string;unitLabel:string;mystery:boolean;big?:boolean};
export function BountyReveal({award,onDone,onReveal}:{award:BountyAward;onDone:()=>void;onReveal?:(big:boolean)=>void}){
 const [phase,setPhase]=useState('sealed');
 const big=!!(award.mystery&&award.big);
 useEffect(()=>{
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduced){setPhase('revealed');onReveal?.(big);}
  const timers=reduced?[window.setTimeout(onDone,2200)]:[window.setTimeout(()=>setPhase('opening'),SEALED_MS),window.setTimeout(()=>{setPhase('revealed');onReveal?.(big);},SEALED_MS+600),window.setTimeout(onDone,SEALED_MS+3750)];
  return()=>timers.forEach(t=>window.clearTimeout(t));
 },[award.id,big,onDone,onReveal]);
 return <section className={'bounty-reveal '+phase+(big?' big':'')} aria-label="Bounty reveal" data-phase={phase}>
  <div className="bounty-aura" aria-hidden="true"/>
  {big && <div className="bounty-rainbow" aria-hidden="true"/>}
  {big && <div className="bounty-fireworks" aria-hidden="true">{FIREWORKS.map((f,i)=><i key={i} style={{'--fx':f.x,'--fy':f.y,'--fc':f.color,'--fd':f.delay} as CSSProperties}/>)}</div>}
  <div className="bounty-rays" aria-hidden="true">{Array.from({length:16},(_,i)=><i key={i} style={{'--angle':`${i*22.5}deg`,'--delay':`${i%4*45}ms`} as CSSProperties}/>)}</div>
  <div className="bounty-sparks" aria-hidden="true">{Array.from({length:18},(_,i)=><i key={i} style={{'--x':`${Math.cos(i*2.4)*(100+i%4*18)}px`,'--y':`${Math.sin(i*2.4)*(100+i%3*20)}px`,'--turn':`${i*67}deg`,'--delay':`${i%5*40}ms`} as CSSProperties}/>)}</div>
  {award.mystery ? <div className="bounty-chest" aria-hidden="true"><div className="bounty-chest-glow"/><div className="bounty-chest-body"><div className="bounty-chest-lock"/><div className="bounty-chest-key"/></div><div className="bounty-chest-lid"><b>?</b></div></div>
   : <div className="bounty-envelope" aria-hidden="true"><div className="bounty-envelope-lid"/><div className="bounty-envelope-face"/><div className="bounty-seal">♠</div></div>}
  <div className="bounty-award" role="status" aria-live="polite">{big && <p className="bounty-big-title">BIG BOUNTY!</p>}<div className={award.mystery ? 'bounty-value bounty-board' : 'bounty-value'}><p className="bounty-eyebrow">{award.mystery?'MYSTERY BOUNTY':'KNOCKOUT BOUNTY'}</p><strong className="bounty-amount">+{award.valueLabel}</strong><span className="bounty-unit">{award.unitLabel}</span></div><p className="bounty-winner">{award.winnerNick}</p><p className="bounty-knockout">Knocked out {award.bustedNick}</p></div>
  <button className="bounty-dismiss" type="button" onClick={onDone} aria-label="Dismiss bounty reveal">Continue <span aria-hidden="true">›</span></button>
 </section>;
}
