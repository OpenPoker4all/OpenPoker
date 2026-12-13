import { useEffect, useRef, useState } from 'react';
import { organizersApi, type ClubCoupon, type OrganizerClub } from '../lib/organizers-api';
import { useApp } from '../lib/store';
import './club-coupons.css';

const money = (cents: number) => '$' + (cents / 100).toFixed(2);

export function ClubCoupons({ club, onJoined }: { club?: OrganizerClub; onJoined?: () => Promise<void> }) {
  const { user, navigate } = useApp();
  const [coupons, setCoupons] = useState<ClubCoupon[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ signature: string; key: string } | null>(null);
  const account = user && !user.is_guest ? user.id : null;
  useEffect(() => {
    setCoupons([]);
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
  if (club && (!club.entryFeeCents || !available.length)) return null;

  async function redeem(coupon: ClubCoupon) {
    const amountCents = club?.entryFeeCents ?? coupon.remainingCents;
    const target = club ? 'join ' + club.name : 'convert the remaining balance into Organizer service fee credit';
    if (busy || !window.confirm('Use ' + money(amountCents) + ' to ' + target + '? This cannot be undone.')) return;
    const organizerId = club?.ownerId ?? null;
    const signature = JSON.stringify([account, coupon.code, amountCents, organizerId]);
    if (request.current?.signature !== signature) request.current = { signature, key: crypto.randomUUID() };
    setBusy(true);
    try {
      const result = await organizersApi.redeemCoupon({ code:coupon.code, organizerId, amountCents, key:request.current.key });
      setCoupons(result.coupons);
      setMessage(club ? 'Club membership activated.' : money(amountCents) + ' added to your Organizer fee credit.');
      if (onJoined) await onJoined();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Check your coupon balance before retrying.');
    } finally { setBusy(false); }
  }

  return <section className="club-coupons" aria-label="My coupons">
    <h3>{club ? 'Use a coupon' : 'My coupons'}</h3>
    {!club && <p>Verified extra Club payments appear here. Use a coupon for a paid Club entry or convert its balance to Organizer service fees. Coupons stay on your account and cannot be withdrawn.</p>}
    {!club && !available.length && !message && <p>No available coupons.</p>}
    {available.map(c => <div className="coupon-line" key={c.code}>
      <div><strong>{money(c.remainingCents)} available</strong><code>{c.code}</code></div>
      {!club && <button type="button" onClick={() => navigate('/organizers')}>Find a Club</button>}
      <button type="button" disabled={busy} onClick={() => void redeem(c)}>{club ? 'Join for ' + money(club.entryFeeCents) : 'Apply to Organizer fees'}</button>
    </div>)}
    {message && <p role="status">{message}</p>}
  </section>;
}
