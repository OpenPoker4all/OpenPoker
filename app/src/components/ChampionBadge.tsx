import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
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
  const [wins, setWins] = useState(0);
  useEffect(() => {
    let active = true;
    api.myCrown().then(result => { if (active) setWins(result.wins); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return <ChampionBadge wins={wins} />;
}
