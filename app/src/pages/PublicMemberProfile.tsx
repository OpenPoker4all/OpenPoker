import { ChampionBadge } from '../components/ChampionBadge';
import React,{useEffect,useState} from 'react';
import {PageShell} from '../components/PageShell';
import {Avatar} from '../components/Avatar';
import {api} from '../lib/api';
import {useApp} from '../lib/store';

export function PublicMemberProfile({memberId}:{memberId:number}){
  const {navigate}=useApp();
  const [profile,setProfile]=useState<any>(null),[error,setError]=useState('');
  useEffect(()=>{let active=true;setProfile(null);setError('');api.userProfile(memberId).then(value=>{if(active)setProfile(value);}).catch((failure:any)=>{if(active)setError(failure?.message||'Member not found');});return()=>{active=false;};},[memberId]);
  return <PageShell activeTop="account"><main className="page" aria-label="Public member profile">
    <button className="btn btn-ghost btn-sm" onClick={()=>navigate('/tournaments')}>← Tournaments</button>
    {error?<div className="card"><h1 className="page-title">Member unavailable</h1><p className="muted">{error}</p></div>:!profile?<p role="status">Loading member profile…</p>:<>
      <header className="profile-head">
        <div className="avatar-ring" style={{width:92,height:92}}><div className="inner"><Avatar name={profile.user.nick} src={profile.user.avatar} size={86}/></div><span className="vip-badge">{profile.user.vip_level}</span></div>
        <div><h1 className="page-title">{profile.user.nick}</h1><p className="muted small">{profile.user.country||'Local'} · Member since {String(profile.user.created_at||'').slice(0,10)}</p><span className="tag gtd">VIP {profile.user.vip_level}</span></div>
      </header>
      <ChampionBadge wins={profile.crownWins} />
      <section className="grid g4 profile-stats" aria-label="Member achievements">
        <div className="card"><div className="muted small">Tournament trophies</div><div className="stat-big gold">{profile.trophyCount??0}</div></div>
        <div className="card"><div className="muted small">Tournament wins rank</div><div className="stat-big">{profile.tournamentWinsRank ? `#${profile.tournamentWinsRank}` : '—'}</div><div className="muted small">{profile.tournamentWinsMetric}</div></div>
        <div className="card"><div className="muted small">Hands recorded</div><div className="stat-big">{profile.stats?.played??0}</div></div>
        <div className="card"><div className="muted small">Hands won</div><div className="stat-big">{profile.stats?.won??0}</div></div>
      </section>
    </>}
  </main></PageShell>;
}
