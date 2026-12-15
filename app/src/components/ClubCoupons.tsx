import { appLocale } from '../lib/appLocale';
import { useEffect, useRef, useState } from 'react';
import { organizersApi, type ClubCoupon, type OrganizerClub } from '../lib/organizers-api';
import { useApp } from '../lib/store';
import './club-coupons.css';

export const credits = (cents:number) => (cents/100).toLocaleString(appLocale(),{maximumFractionDigits:2}) + (Math.abs(cents)===100?' credit':' credits');


export function ClubCoupons({ club, onJoined, highlight, onRedeemed }: { onRedeemed?: () => void; highlight?: string; club?: OrganizerClub; onJoined?: () => Promise<void> }) {
  const { user, navigate } = useApp();
  const [coupons, setCoupons] = useState<ClubCoupon[]>([]);
  const [walletEnabled, setWalletEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ signature: string; key: string } | null>(null);
  const account = user && !user.is_guest ? user.id : null;
  useEffect(() => {
    setCoupons([]);
    setLoaded(false);
    setWalletEnabled(false);
    setMessage('');
  }, [account, club?.ownerId]);

  useEffect(() => {
    if (!account || busy) return;
    let current = true;
    let loading = false;
    const failure = 'Could not load coupons. Retrying shortly.';
    const refresh = async () => {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const data = await organizersApi.coupons();
        if (current) {
          setCoupons(data.coupons);
          setWalletEnabled(data.walletEnabled === true);
          setLoaded(true);
          setMessage(previous => previous === failure ? '' : previous);
        }
      } catch {
        if (current && !club) setMessage(failure);
      } finally { loading = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [account, club?.ownerId, busy]);

  if (!account) return null;
  const available = coupons.filter(c => c.remainingCents > 0 && c.remainingCents >= (club?.entryFeeCents || 0));
  if (highlight) available.sort((a, b) => Number(b.code === highlight) - Number(a.code === highlight));
  if (club && (!club.entryFeeCents || !available.length)) return null;

  async function redeem(coupon: ClubCoupon) {
    const amountCents = club?.entryFeeCents ?? coupon.remainingCents;
    if (busy || (club && !window.confirm('Use ' + credits(amountCents) + ' to join ' + club.name + '? This cannot be undone.'))) return;
    const organizerId = club?.ownerId ?? null;
    const signature = JSON.stringify([account, coupon.code, amountCents, organizerId]);
    if (request.current?.signature !== signature) request.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const result = await organizersApi.redeemCoupon({ target:club ? undefined : 'wallet', code:coupon.code, organizerId, amountCents, key:request.current.key });
      setCoupons(result.coupons);
      setMessage(club ? 'Club membership activated.' : credits(amountCents) + ' added to your wallet.');
      if (!club) onRedeemed?.();
      if (onJoined) await onJoined();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Check your coupon balance before retrying.');
    } finally { setBusy(false); }
  }

  return <section className="club-coupons" aria-label="My coupons">
    <h3>{club ? 'Use a coupon' : 'My coupons'}</h3>
    {!club && !loaded && !message && <p>Loading coupons…</p>}
    {!club && loaded && !available.length && !message && <p>No available coupons. Verified extra Club payments appear here.</p>}
    {available.map(c => <div className="coupon-line" key={c.code}>
      <CouponTicket cents={c.remainingCents} code={c.code} />
      <div className="coupon-actions">
        {!club && <button type="button" onClick={() => navigate('/organizers')}>Find a Club</button>}
        {(club || walletEnabled) && <button type="button" disabled={busy} onClick={() => void redeem(c)}>{club ? 'Join for ' + credits(club.entryFeeCents) : busy ? 'Redeeming…' : 'Redeem ' + credits(c.remainingCents)}</button>}
      </div>
    </div>)}
    {!club && !walletEnabled && available.length > 0 && <p>Credit redemption is unavailable. You can still use a coupon for eligible Club entry.</p>}
    {!club && available.length > 0 && <p>Only for this account · No cash withdrawals</p>}
    {message && <p role="status">{message}</p>}
    {!club && !onRedeemed && <button className="coupon-all" onClick={() => navigate('/credits')}>View credits and history →</button>}
  </section>;
}

export function CouponTicket({ cents, code, label, children }: { cents: number; code?: string; label?: React.ReactNode; children?: React.ReactNode }) {
  return <div className="coupon-ticket">
    <div>
      <span>{label ?? 'OpenPlayers coupon'}</span>
      <strong>{credits(cents)}</strong>
      {code && <code>{code}</code>}
      {children}
    </div>
    <svg viewBox="0 0 84 100" aria-hidden="true">
      <circle cx="42" cy="50" r="36" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="42" cy="50" r="31" fill="none" stroke="currentColor" strokeDasharray="1 3" strokeWidth="3" />
      <path d="M42 25C35 36 21 41 21 52a12 12 0 0 0 19 10q-1 7-7 11h18q-6-4-7-11a12 12 0 0 0 19-10C63 41 49 36 42 25Z" fill="currentColor" />
    </svg>
  </div>;
}
