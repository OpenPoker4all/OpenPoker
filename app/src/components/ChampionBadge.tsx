import React, { useEffect, useState } from 'react';
import { CrownCelebration, crownDate } from './CrownCelebration';
import { api, type CrownCertificate } from '../lib/api';
import { ProtectedImage } from './BrowserSurface';
import './champion.css';

export function ChampionBadge({ wins }: { wins: number }) {
  if (!(wins > 0)) return null;
  return <div className="sc-medal">
    <ProtectedImage src="/assets/ui/emblems/emblem-crown.webp" alt="" />
    <div><strong>Sunday Crown Champion</strong><span>{wins} {wins === 1 ? 'title' : 'titles'} · Play Money</span></div>
  </div>;
}

export function MyChampionBadge() {
  const [titles, setTitles] = useState<CrownCertificate[]>([]);
  const [selected, select] = useState<CrownCertificate>();
  useEffect(() => {
    let active = true;
    api.myCrown().then(result => { if (active) setTitles(result.certificates || []); }).catch(() => {});
    return () => { active = false; };
  }, []);
  if (!titles.length) return null;
  return <>
    <ChampionBadge wins={titles.length} />
    <details className="sc-collection">
      <summary>My winner certificates ({titles.length})</summary>
      {titles.map((title,i)=><button type="button" className="btn btn-dark" key={i} onClick={()=>select(title)}>
        {crownDate(title.start)} · {title.club}
      </button>)}
    </details>
    {selected && <CrownCelebration certificate={selected} close={()=>select(undefined)} />}
  </>;
}
