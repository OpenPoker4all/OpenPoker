import { useCallback, useEffect, useState } from 'react';
import { organizerFundingApi, type FundingClub } from '../lib/organizer-funding-api';
import { ClubSettlement } from './ClubSettlement';
import { OrganizerFunding } from './OrganizerFunding';
import { appLocale } from '../lib/appLocale';
import { ClubCreditPrice, creditPriceUsd } from './ClubCreditPrice';
import { ClubChipBadge } from './ClubChipBadge';
import '../club-credit-price.css';

export function ClubCashier({userId}: {userId:number}) {
  const [clubs,setClubs]=useState<FundingClub[]>([]), [selected,select]=useState(0);
  const [error,setError]=useState(''), [ready,setReady]=useState(false), [sales,setSales]=useState(false);
  const load=useCallback(async()=>{
    const {clubs,playerSales}=await organizerFundingApi.clubs(); setClubs(clubs); setSales(playerSales===true); setReady(true);
    select(old=>clubs.some(c=>c.id===old)?old:clubs[0]?.id??0);
  },[]);
  const retry = useCallback(() => {
    setError('');
    void load().catch(e => setError(e.message || 'Could not load clubs.'));
  }, [load]);
  useEffect(retry, [retry]);
  const club=clubs.find(c=>c.id===selected);
  return <section className="cashier-card"><h1>Club credits</h1>
    {error ? <p role="alert">{error} <button type="button" onClick={retry}>Retry</button></p> : !ready ? <p>Loading clubs…</p> : !club ? <p>Join an organizer’s club to request credits.</p> : <>
    <div className="ccp">
      <label className="ccp-club">Club<select value={selected} onChange={e=>select(Number(e.target.value))}>{clubs.map(c=><option key={c.id} value={c.id}>{c.nick} (#{c.id})</option>)}</select></label>
      {sales && club.id!==userId && (club.cents===null
        ? <div className="ccp-rate is-unset"><b>Priced per request</b><span>The organizer quotes each request individually.</span></div>
        : <div className="ccp-rate"><b>{creditPriceUsd(club.cents)}</b><span>per credit (USD) · 1 credit = 1 Cash Chip in this club</span></div>)}
      <p className="ccp-note"><span className="ccb-club-label"><ClubChipBadge badge={club.badge} organizerId={club.id} clubName={club.nick} size={22} /><span>Your poker balance in this club: <strong>{club.balance.toLocaleString(appLocale())} Cash Chips</strong>. Play Money stays separate.</span></span></p>
    </div>
    {club.id===userId && <ClubCreditPrice userId={userId} onSaved={load} />}
    {club.id===userId && <ClubSettlement />}
    <OrganizerFunding key={club.id} userId={userId} organizerId={club.id===userId?undefined:club.id} onChange={load}/>
    </>}
  </section>;
}
