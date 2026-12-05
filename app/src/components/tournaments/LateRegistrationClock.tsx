import React, {useEffect, useState} from 'react';
import {eventClock} from '../../lib/mobileLobby';
import type {TournamentLike} from '../../lib/tournamentFilters';
import './late-registration-clock.css';

export function LateRegistrationClock({t}: {t: TournamentLike}) {
  const [now,setNow]=useState(Date.now());
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return ()=>window.clearInterval(timer);},[]);
  if(t.status!=='running') return null;
  const clock=eventClock(t,now);
  if(clock.tone!=='late') return null;
  return <span className={"late-registration-clock"+(clock.value.includes('min')?' long':'')} aria-label={`Late registration closes in ${clock.value}`}>{clock.value}</span>;
}
