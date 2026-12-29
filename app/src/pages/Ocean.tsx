import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { sound } from '../lib/sound';
import { PageShell } from '../components/PageShell';
import { PROMO_ART } from '../lib/promoArt';
import { playMoney } from '../lib/tournamentMoney';
/* The Ocean Rewards screen lives in Rewards.tsx (/ocean and /rewards), as GGPoker has one Ocean Rewards. */

export function GGCare() {
  const { user, refreshUser, toast, navigate } = useApp();
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => { try { setData(await api.ggcare()); } catch { /* ignore */ } };
  useEffect(() => { load(); }, []);

  const claim = async () => {
    setBusy(true);
    try {
      const r = await api.claimCare();
      sound.play('mission');
      toast({ kind: 'reward', title: 'Player Care bonus claimed', body: playMoney(r.amount) });
      await load(); await refreshUser();
    } catch (e: any) { toast({ kind: 'error', title: 'Player Care', body: e.message }); }
    finally { setBusy(false); }
  };

  return (
    <PageShell activeTop="account">
      <div className="page" style={{ paddingTop: 12 }}>
        <div className="care-hero">
          <img src={PROMO_ART.care} alt="" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          <div className="care-overlay" />
          <div className="care-content">
            <div className="th-kicker">#THANKSOPENPLAYERS</div>
            <h1>Player Care</h1>
            <p>Bad beat protection, daily prizes and a thank-you for playing.</p>
            <div className="care-jackpot">Bad Beat Jackpot <b>{data?.jackpot == null ? '—' : playMoney(data.jackpot)}</b></div>
          </div>
        </div>

        <div className="grid g3" style={{ marginTop: 14 }}>
          <div className="card">
            <div className="panel-title">Daily care bonus</div>
            <p className="muted small">A small thank-you every day you play. No wagering, credited instantly.</p>
            <button className={'btn btn-gold btn-block '} disabled={busy || data?.claimed} onClick={claim}>
              {data?.claimed ? `Claimed ${playMoney(data.amount)}` : busy ? 'Claiming…' : 'Claim daily bonus'}
            </button>
          </div>
          <div className="card">
            <div className="panel-title">Bad beat jackpot</div>
            <div className="kv"><span>Current pool</span><b className="gold">{data?.jackpot == null ? '—' : playMoney(data.jackpot)}</b></div>
            <div className="kv"><span>Qualifying hand</span><b>Hold’em: quad eights or better with both hole cards. Omaha: straight flush or better.</b></div>
            <div className="kv"><span>Pool paid per hit</span><b>10%</b></div>
            <div className="kv"><span>Beating hand’s share of payout</span><b>25%, rounded down</b></div>
          </div>
          <div className="card">
            <div className="panel-title">Your care status</div>
            <div className="kv"><span>Player</span><b>{user?.nick}</b></div>
            <div className="kv"><span>VIP level</span><b>{user?.vip_level}</b></div>
            <div className="kv"><span>Daily bonus</span><b>{data?.claimed ? 'Claimed today' : 'Available'}</b></div>
            <button className="btn btn-ghost btn-sm btn-block" style={{ marginTop: 8 }} onClick={() => navigate('/rewards')}>All rewards</button>
          </div>
        </div>

        <div className="panel-title" style={{ marginTop: 18 }}>How it works</div>
        <div className="grid g3">
          {[
            ['1', 'Play an eligible cash game', 'The jackpot is paid on qualifying single-board showdowns.'],
            ['2', 'Lose an eligible pot', 'Your qualifying hand must lose to a stronger hand.'],
            ['3', 'Split the payout', 'Other dealt-in players split 25%. The beaten hand receives the balance, including rounding and any unallocated table share.'],
          ].map(([n, t, b]) => (
            <div key={n} className="card"><div style={{ fontSize: 22, color: '#e7b64b', fontWeight: 900 }}>{n}</div><b style={{ color: '#eee' }}>{t}</b><div className="muted small">{b}</div></div>
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 10 }}>Player Care is part of the local play-money simulation. No real money is involved.</p>
      </div>
    </PageShell>
  );
}
