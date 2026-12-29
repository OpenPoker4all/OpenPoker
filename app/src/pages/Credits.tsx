import { serverDate } from '../lib/serverTime';
import { WorkspaceMark } from '../components/WorkspaceMark';
import { appLocale } from '../lib/appLocale';
import { useEffect, useState } from 'react';
import { PageShell } from '../components/PageShell';
import { ClubCoupons, credits } from '../components/ClubCoupons';
import { organizerBillingApi, type WalletPage } from '../lib/organizer-billing-api';
import { useApp } from '../lib/store';
import './credits.css';

const names: Record<string,string> = {
  promotional_credit:'Promotional coupon', welcome_credit:'Welcome Coupon', house_credit:'First paid Club entry bonus',
  house_credit_reversed:'Entry bonus returned after a refund',
  coupon_credit:'Coupon redeemed', credit_topup:'Credits added',
  credit_refund_reserved:'Refund reserved', credit_refund_cancelled:'Refund cancelled',
  squeeze_3d:'3D Squeeze', setup:'Game setup', cash_hour:'Table hosting',
  table_edit:'Table changes', reschedule:'Schedule change', tournament_entrants:'Tournament entries',
};

export function Credits() {
  const { user, navigate } = useApp();
  return <PageShell activeTop="account">
    <main className="page op-wallet">
      <h1 className="op-title"><WorkspaceMark name="wallet" /> OpenPlayers Credits</h1>
      {user && !user.is_guest ? <Balance key={user.id} /> :
        <button onClick={() => navigate('/login')}>Sign in to view your credits</button>}
    </main>
  </PageShell>;
}

function Balance() {
  const [page,setPage] = useState<WalletPage>();
  const [revision,setRevision] = useState(0);
  const [before,setBefore] = useState<number>();
  const [error,setError] = useState(false);
  const [loading,setLoading] = useState(true);
  function refresh() {
    setBefore(undefined);
    setRevision(n => n+1);
  }
  useEffect(() => {
    const resume = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange',resume);
    return () => document.removeEventListener('visibilitychange',resume);
  },[]);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(false);
    organizerBillingApi.wallet(before).then(data => {
      if (current) setPage(old => before && old ? { ...old, entries:[...old.entries,...data.entries], more:data.more } : data);
    }).catch(() => { if (current) setError(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  },[revision,before]);
  return <>
    <section className="op-balance" aria-live="polite">
      Available balance
      <strong>{page ? credits(page.balance_cents) : '—'}</strong>
      <p>1 credit covers $1 in eligible OpenPlayers services. Credits stay on this account and cannot be withdrawn or used as chips.</p>
    </section>
    {error && <button onClick={refresh}>Balance may be out of date. Tap to refresh</button>}
    <ClubCoupons onRedeemed={() => { setPage(undefined); refresh(); }} />
    <PromoClaim onClaim={() => { setPage(undefined); refresh(); }} />
    <h2>Transaction history</h2>
    {!error && page && !page.entries.length && <p>Your first credit or payment will appear here.</p>}
    <div className="op-history">
    {page?.entries.map(row => <div className="op-movement" key={row.id}>
      <div>{row.kind === 'membership' ? (row.role === 'contributor' ? 'Creator membership' : 'Organizer membership') :
        row.kind === 'welcome_credit' && row.role ? <>{names[row.kind]} · {row.role === 'contributor' ? 'Creator' : 'Organizer'}</> :
        names[row.kind] ?? row.kind.replaceAll('_',' ')}
        <time dateTime={row.created_at}>{(serverDate(row.created_at) ?? new Date(row.created_at)).toLocaleString(appLocale(),{dateStyle:'medium',timeStyle:'short'})}</time>
      </div>
      <b className={row.amount_cents>0?'incoming':''}>{row.amount_cents>0?'+':'−'}{credits(Math.abs(row.amount_cents))}</b>
    </div>)}
    </div>
    {loading && <p role="status">Loading credits…</p>}
    {!loading && !error && page?.more && <button onClick={() => setBefore(page.entries[page.entries.length-1].id)}>Show older transactions</button>}
  </>;
}

function PromoClaim({onClaim}:{onClaim:()=>void}) {
  const [code,setCode] = useState('');
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  return <form className="op-promo" onSubmit={async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const result = await organizerBillingApi.claimPromo(code.trim());
      setMessage(credits(result.amountCents)+' added to your wallet.');
      setCode('');
      onClaim();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Please try again.'); }
    finally { setBusy(false); }
  }}>
    <label>Promotional code<input value={code} maxLength={64} enterKeyHint="go" onChange={e=>{
      setCode(e.target.value);
      setMessage('');
    }} placeholder="Paste your code" autoComplete="off" spellCheck={false} required /></label>
    <button type="submit" disabled={busy || !code.trim()}>{busy?'Redeeming…':'Redeem code'}</button>
    {message && <p role="status">{message}</p>}
  </form>;
}
