import { localMinute } from '../../lib/serverTime';
import React, { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/store';
import { sound } from '../../lib/sound';
import { playMoney, playName } from '../../lib/tournamentMoney';
import { walletAmount } from '../../lib/timelineText';
import './pass-missions.css';
import { appLocale } from '../../lib/appLocale';

type Mission = { id: string; title: string; description: string; goal: number; progress: number; reward: number; reward_kind: string; claimed: number | boolean };
type Tx = { id: number; kind: string; amount: number; memo: string; created_at: string };
const isTournamentMission = (m: Mission) => /tourn/i.test(`${m.id} ${m.title}`);
type Tab = 'ggpass' | 'missions' | 'wheel' | 'history';

const TABS: ReadonlyArray<readonly [Tab, string]> = [['ggpass', 'OpenPlayers Pass'], ['missions', 'Daily missions'], ['wheel', 'Prize Wheel'], ['history', 'History']];
const WHEEL = [500, 2500, 1000, 10000, 0, 25000, 5000, 100000] as const;
const WHEEL_LABEL = (v: number) => (v >= 1000 ? `${v / 1000}K` : String(v));
const HISTORY_KINDS = ['fishbuffet', 'claim', 'daily', 'mission'];
const SPIN_MS = 4200;
const n = (v: number) => Math.trunc(v).toLocaleString(appLocale());
/** Play Money from cents, always with its name: "50 Play Money". */
const trimCents = (s: string) => (s.endsWith('.00') ? s.slice(0, -3) : s);
const pm = (cents: number) => `${trimCents(playMoney(cents))} Play Money`;
/** What a claim adds to the wallet: tickets and gems are counts, "PLAY" is whole Play Money, "USD" is hundredths of it. */
const missionReward = (m: Mission) => (m.reward_kind === 'TICKET' ? (m.reward === 1 ? '1 ticket' : `${n(m.reward)} tickets`)
  : m.reward_kind === 'GEM' ? `${n(m.reward)} Diamonds` : `${trimCents(walletAmount(m.reward_kind, m.reward))} Play Money`);
const trackReward = (i: number) => (i % 3 === 0 ? 'Tournament ticket' : i % 3 === 1 ? '2,500 Play Money' : 'Mystery gift');
const authHeader = () => ({ authorization: `Bearer ${localStorage.getItem('ggpoker.token')}` });
const asTab = (t?: string): Tab => (TABS.some(([k]) => k === t) ? (t as Tab) : 'ggpass');

/** Pass & Missions: OpenPlayers Pass level, daily freebie, missions, the Prize Wheel and their history, all in Play Money. */
export function PassMissions({ initialTab }: { initialTab?: string }) {
  const { user, refreshUser, toast, navigate } = useApp();
  const [tab, setTab] = useState<Tab>(asTab(initialTab));
  useEffect(() => { if (initialTab) setTab(asTab(initialTab)); }, [initialTab]);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [tx, setTx] = useState<Tx[]>([]);
  const [daily, setDaily] = useState({ claimed: false, amount: 0 });
  const [claiming, setClaiming] = useState(false);
  const [spin, setSpin] = useState(0);
  const [spinning, setSpinning] = useState(false);

  const loadMissions = async () => {
    try { setMissions((await api.missions()).missions); } catch (e: any) { toast({ kind: 'error', title: 'Missions', body: e.message }); }
  };
  useEffect(() => {
    void loadMissions();
    api.cashier().then((r) => setTx(r.transactions)).catch(() => {});
    fetch('/api/rewards/daily', { headers: authHeader() })
      .then((r) => r.json()).then((d) => setDaily({ claimed: !!d.claimed, amount: d.amount || 0 })).catch(() => {});
  }, []);

  const claimDaily = async () => {
    setClaiming(true);
    try {
      const res = await fetch('/api/rewards/daily', { method: 'POST', headers: authHeader() }).then((r) => r.json());
      if (res.error) throw new Error(res.error);
      sound.play('mission');
      setDaily({ claimed: true, amount: res.amount });
      toast({ kind: 'reward', title: 'Daily freebie claimed', body: pm(res.amount) });
      await refreshUser();
    } catch (e: any) { toast({ kind: 'error', title: 'Daily freebie', body: e.message }); } finally { setClaiming(false); }
  };

  const claim = async (m: Mission) => {
    try {
      await api.claimMission(m.id);
      sound.play('mission');
      toast({ kind: 'reward', title: 'Reward claimed', body: `+${missionReward(m)}` });
      await loadMissions(); await refreshUser();
    } catch (e: any) { toast({ kind: 'error', title: 'Cannot claim', body: e.message }); }
  };

  const doSpin = async () => {
    if (spinning) return;
    setSpinning(true);
    try {
      const res = await api.spin();
      setSpin(6 * 360 + (360 - (res.index * 45 + 22.5)));
      await new Promise((r) => setTimeout(r, SPIN_MS));
      sound.play(res.index ? 'win' : 'fold');
      if (res.amount) { toast({ kind: 'reward', title: 'Wheel prize!', body: `You won ${pm(res.amount)}` }); await refreshUser(); }
      else toast({ kind: 'info', title: 'No prize this time', body: 'Your next free spin unlocks tomorrow.' });
    } catch (e: any) { toast({ kind: 'error', title: 'Spin failed', body: e.message }); } finally { setSpinning(false); }
  };

  const xp = user?.xp ?? 0;
  const level = user?.vip_level ?? 1;
  const levelXp = level * level * 1200;
  const pct = Math.min(100, Math.round(((xp % levelXp) / levelXp) * 100));
  const history = tx.filter((t) => HISTORY_KINDS.includes(t.kind));

  return (
    <div className="pmx">
      <h2 className="ocean-store-title">Pass & Missions</h2>
      <div className="pmx-head">
        <div className="pmx-stat"><span>OpenPlayers Pass</span><b>Level {level}</b><small>{n(levelXp - (xp % levelXp))} XP to the next level</small></div>
        <div className="pmx-stat"><span>VIP points</span><b>{n(user?.vip_points ?? 0)}</b><small>Earned at the tables</small></div>
        <div className="pmx-stat"><span>Daily freebie</span><b>{daily.claimed ? pm(daily.amount) : 'Ready'}</b><small>{daily.claimed ? 'Claimed today' : '5 to 52.50 Play Money a day'}</small></div>
      </div>

      <div className="pmx-tabs" role="tablist" aria-label="Pass & Missions">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {tab === 'ggpass' && (
        <>
          <section className="pmx-card pmx-level">
            <div className="pmx-row"><b>Level {level}</b><span>{n(xp % levelXp)} / {n(levelXp)} XP</span></div>
            <div className="pmx-bar" aria-label={`${pct}% to level ${level + 1}`}><i style={{ width: `${pct}%` }} /></div>
          </section>
          <div className="pmx-grid">
            <section className="pmx-card pmx-promo">
              <img src="/assets/promo/freebie.webp" alt="" loading="lazy" />
              <h3>Daily freebie</h3>
              <p>Open a gift of 5 to 52.50 Play Money once every day.</p>
              <button type="button" className="pmx-btn" disabled={daily.claimed || claiming} onClick={claimDaily}>
                {daily.claimed ? `Claimed ${pm(daily.amount)}` : claiming ? 'Opening…' : "Open today's gift"}
              </button>
            </section>
            <section className="pmx-card pmx-promo">
              <img src="/assets/promo/care.webp" alt="" loading="lazy" />
              <h3>Bad beat jackpot</h3>
              <p>A qualifying loss at showdown can win a share of the Play Money jackpot.</p>
              <button type="button" className="pmx-btn pmx-ghost" onClick={() => navigate('/ggcare')}>Pool and payout rules</button>
            </section>
            <section className="pmx-card pmx-promo">
              <img src="/assets/promo/leaderboard.webp" alt="" loading="lazy" />
              <h3>Leaderboard</h3>
              <p>See where your trophies rank against every player.</p>
              <button type="button" className="pmx-btn pmx-ghost" onClick={() => navigate('/leaderboard')}>View leaderboard</button>
            </section>
          </div>
          <h3 className="pmx-sub">Reward track</h3>
          <ol className="pmx-track">
            {Array.from({ length: 10 }, (_, i) => (
              <li key={i} className={i + 1 <= level ? 'on' : ''}><span>Level {i + 1}</span><b>{trackReward(i)}</b></li>
            ))}
          </ol>
        </>
      )}

      {tab === 'missions' && (
        <div className="pmx-grid pmx-grid-2">
          {missions.map((m) => {
            const done = m.progress >= m.goal;
            return (
              <section key={m.id} className="pmx-card">
                <div className="pmx-row"><h3>{m.title}</h3><span className="pmx-tag">{m.reward_kind === 'TICKET' ? 'Ticket' : m.reward_kind === 'GEM' ? 'Diamonds' : 'Play Money'}</span></div>
                <p>{m.description}</p>
                <div className="pmx-bar"><i style={{ width: `${Math.min(100, (m.progress / m.goal) * 100)}%` }} /></div>
                <div className="pmx-row"><span>{n(m.progress)} / {n(m.goal)}</span><b className="pmx-gold">{missionReward(m)}</b></div>
                {done || m.claimed
                  ? <button type="button" className={'pmx-btn' + (m.claimed ? ' pmx-ghost' : '')} disabled={!!m.claimed} onClick={() => claim(m)}>{m.claimed ? 'Claimed' : 'Claim reward'}</button>
                  : <button type="button" className="pmx-btn pmx-ghost" onClick={() => navigate(isTournamentMission(m) ? '/tournaments' : '/')}>{isTournamentMission(m) ? 'See tournaments' : 'Play now'}</button>}
              </section>
            );
          })}
          {!missions.length && <p className="pmx-empty">No active missions.</p>}
        </div>
      )}

      {tab === 'wheel' && (
        <section className="pmx-card wheel-wrap pmx-wheel">
          <div className="wheel" style={{ transform: `rotate(${spin}deg)` }}>
            {WHEEL.map((v, i) => {
              const ang = ((i * 45 + 22.5) * Math.PI) / 180;
              return <div key={i} className="wheel-seg" style={{ left: `${50 + 37 * Math.sin(ang)}%`, top: `${50 - 37 * Math.cos(ang)}%`, transform: 'translate(-50%,-50%)' }}><span>{WHEEL_LABEL(v)}</span></div>;
            })}
            <div className="wheel-center">🐟</div>
          </div>
          <div className="pmx-wheel-side">
            <h3>Prize Wheel</h3>
            <p>One free spin every day. Prizes are Play Money and land in your balance at once.</p>
            <div className="pmx-row"><span>Your VIP points</span><b>{n(user?.vip_points ?? 0)}</b></div>
            <div className="pmx-row"><span>Top prize</span><b className="pmx-gold">100,000 Play Money</b></div>
            <button type="button" className="pmx-btn" disabled={spinning} onClick={doSpin}>{spinning ? 'Spinning…' : 'Spin the wheel'}</button>
          </div>
        </section>
      )}

      {tab === 'history' && (
        <section className="pmx-card pmx-table">
          <table>
            <thead><tr><th>Type</th><th>Play Money</th><th>Memo</th><th>Date</th></tr></thead>
            <tbody>
              {history.map((t) => (
                <tr key={t.id}>
                  <td className="pmx-cap">{t.kind}</td>
                  <td className={t.amount >= 0 ? 'pmx-up' : 'pmx-down'}>{t.amount >= 0 ? '+' : ''}{playMoney(t.amount)}</td>
                  <td>{playName(t.memo)}</td><td>{localMinute(t.created_at)}</td>
                </tr>
              ))}
              {!history.length && <tr><td colSpan={4} className="pmx-empty">No rewards history yet.</td></tr>}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
