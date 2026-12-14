import { appLocale } from '../lib/appLocale';
import { useEffect, useRef, useState } from 'react';
import { organizerBillingApi, type WelcomeCoupon } from '../lib/organizer-billing-api';
import '../pages/credits.css';
import { CouponTicket, credits } from './ClubCoupons';

export function WelcomeGift({role}:{role:WelcomeCoupon['role']}) {
  const [gift,setGift] = useState<WelcomeCoupon>();
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    let version = 0;
    async function load(reveal:boolean) {
      const request = ++version;
      try {
        const {coupons} = await organizerBillingApi.welcome();
        if (request !== version) return;
        const coupon = coupons.find(c=>c.role===role);
        setGift(coupon);
        if (reveal && coupon) requestAnimationFrame(()=>card.current?.scrollIntoView({block:'center'}));
      } catch { /* Keep the workspace usable on installations without credit billing. */ }
    }
    const show = () => { void load(true); };
    void load(false);
    window.addEventListener('membership-paid',show);
    return () => { version++; window.removeEventListener('membership-paid',show); };
  },[role]);
  if (!gift && !message) return null;
  const label = <>Welcome Coupon · {role==='organizer'?'Organizer':'Creator'}</>;
  return <section className="op-welcome coupon-line" ref={card}>
    {gift ? <CouponTicket cents={gift.amount_cents} label={label}>
      <time dateTime={gift.expires_at}>Claim by {new Date(gift.expires_at).toLocaleString(appLocale(),{dateStyle:'medium',timeStyle:'short'})}</time>
    </CouponTicket> : <strong>{label}</strong>}
    {message && <p role="status">{!gift && <span aria-hidden="true">✓ </span>}{message}</p>}
    <div className="coupon-actions">
      <a href="#/credits"><span>View credits</span> →</a>
      {gift && <button disabled={busy} onClick={async()=>{
        setBusy(true);
        try {
          const result = await organizerBillingApi.claimWelcome(role);
          setGift(undefined);
          setMessage(credits(result.amountCents)+' added to your wallet.');
          window.dispatchEvent(new Event('welcome-redeemed'));
        } catch (error) { setMessage(error instanceof Error ? error.message : 'Please try again.'); }
        finally { setBusy(false); }
      }}>{busy?'Redeeming…':'Redeem '+credits(gift.amount_cents)}</button>}
    </div>
  </section>;
}
