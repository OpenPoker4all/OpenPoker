import './GoDealPanel.css';
import {useEffect,useState} from 'react';
import {getToken} from '../lib/api';
import { appLocale } from '../lib/appLocale';
type Offer={id:string;awards:{id:number;amount:number}[]};
type Status={interested:boolean;accepted:boolean;offer:Offer|null;completed:Offer|null};
export function GoDealPanel({event,userId}:{event:string;userId:number}){
  const [state,setState]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const url='/api/tournaments/'+encodeURIComponent(event)+'/go-deal';
  useEffect(()=>{
    const abort=new AbortController();
    const poll=async()=>{try{
      const r=await fetch(url,{headers:{authorization:'Bearer '+getToken()},signal:abort.signal});
      if(r.ok){const next=await r.json();if(!abort.signal.aborted)setState(next);}
      else if(!abort.signal.aborted)setState(null);
    }catch{}};
    void poll();const timer=setInterval(poll,1500);
    return ()=>{abort.abort();clearInterval(timer)};
  },[url]);
  const action=async(action:string)=>{setBusy(true);try{
    const r=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+getToken(),'content-type':'application/json'},body:JSON.stringify({action,offerId:state?.offer?.id})});
    const next=await r.json();if(!r.ok)throw Error(next.error);setState(next);setError('');
  }catch(e){setError(e instanceof Error?e.message:'Could not update deal');}finally{setBusy(false)}};
  if(!state)return null;
  const offer=state.completed||state.offer;
  return <section aria-label="Final table deal" className="go-deal-panel">
    {offer?<><strong>{state.completed?'Deal paid':'Final table paused · proposed split'}</strong>
      {offer.awards.map(p=><div key={p.id}>{p.id===userId?'You':'Player '+p.id}: {p.amount.toLocaleString(appLocale())} PLAY</div>)}
      {state.completed?<span>Play continues for finishing places.</span>:<>
      <button disabled={busy||state.accepted} onClick={()=>void action('accept')}>{state.accepted?'Accepted':'Accept split'}</button>
      <button disabled={busy} onClick={()=>void action('reject')}>Reject</button></>}</>:
      <button disabled={busy} onClick={()=>void action(state.interested?'withdraw':'request')}>{state.interested?'Withdraw deal request':'Request a final-table deal'}</button>}
    {error && <span role="alert">{error}</span>}
  </section>;
}
