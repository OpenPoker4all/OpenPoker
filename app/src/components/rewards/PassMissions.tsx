import { nextUtcMidnight } from '../../lib/forYou';
import { sliceCenter, wheelStop } from '../../lib/rewardWheel';
import { localMinute } from '../../lib/serverTime';
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/store';
import { sound } from '../../lib/sound';
import { playMoney, playName } from '../../lib/tournamentMoney';
import { walletAmount, walletName } from '../../lib/timelineText';
import './pass-missions.css';
import { appLocale } from '../../lib/appLocale';

type Mission = { id: string; title: string; description: string; goal: number; progress: number; reward: number; reward_kind: string; claimed: number | boolean };
type Tx = { id: number; currency: string; kind: string; amount: number; memo: string; created_at: string };
const isTournamentMission = (m: Mission) => /tourn/i.test(`${m.id} ${m.title}`);
type Tab = 'ggpass' | 'missions' | 'wheel' | 'history';

const TABS: ReadonlyArray<readonly [Tab, string]> = [['ggpass', 'OpenPlayers Pass'], ['missions', 'Daily missions'], ['wheel', 'Prize Wheel'], ['history', 'History']];
type Daily = Awaited<ReturnType<typeof api.rewardsDaily>>;
const ready = (m: Mission) => !m.claimed && m.progress >= m.goal;
const HISTORY_KINDS = ['fishbuffet', 'claim', 'daily', 'mission', 'ocean_gems', 'honeymoon', 'ggcare'];
const unit = (currency: string, amount: number) => {
  if (Math.abs(amount) === 1 && currency === 'GEM') return 'Gem';
  if (Math.abs(amount) === 1 && currency === 'TICKET') return 'Ticket';
  return walletName(currency);
};
const SPIN_MS = 4200;
const n = (v: number) => Math.trunc(v).toLocaleString(appLocale());
/** Play Money from cents, always with its name: "50 Play Money". */
const trimCents = (s: string) => (s.endsWith('.00') ? s.slice(0, -3) : s);
const pm = (cents: number) => `${trimCents(playMoney(cents))} Play Money`;
/** What a claim adds to the wallet: tickets and gems are counts, "PLAY" is whole Play Money, "USD" is hundredths of it. */
const missionReward = (m: Mission) => (m.reward_kind === 'TICKET' ? (m.reward === 1 ? '1 ticket' : `${n(m.reward)} tickets`)
  : m.reward_kind === 'GEM' ? `${n(m.reward)} ${unit('GEM', m.reward)}` : `${trimCents(walletAmount(m.reward_kind, m.reward))} Play Money`);
const asTab = (t?: string): Tab => (TABS.some(([k]) => k === t) ? (t as Tab) : 'ggpass');

/** Pass progress, daily rewards and their ledger entries in the original wallet units. */
export function PassMissions({ initialTab }: { initialTab?: string }) {
  const { user, refreshUser, toast, navigate } = useApp();
  const [tab, setTab] = useState<Tab>(asTab(initialTab));
  useEffect(() => { if (initialTab) setTab(asTab(initialTab)); }, [initialTab]);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [tx, setTx] = useState<Tx[] | null>(null);
  const [historyFailed, setHistoryFailed] = useState(false);
  const generation = useRef(0);
  const [revision, setRevision] = useState(0);
  const [daily, setDaily] = useState<Daily | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [claimedMission, setClaimedMission] = useState<Mission | null>(null);
  const [claimingMission, setClaimingMission] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [spin, setSpin] = useState(0);
  const [spinning, setSpinning] = useState(false);

  useEffect(() => {
    let live = true;
    setDaily(null);
    setLoadFailed(false);
    setMissions([]);
    setClaimedMission(null);
    setSpin(0);
    api.rewardsDaily().then(r => {
      if (!live) return;
      setDaily(r);
      if (r.wheel?.claimed) {
        const index = r.wheel.prizes.indexOf(r.wheel.amount);
        if (index >= 0) setSpin(wheelStop(index, r.wheel.prizes.length));
      }
    }).catch(() => { if (live) setLoadFailed(true); });
    api.missions().then(r => { if (live) setMissions(r.missions); })
      .catch(() => { if (live) setLoadFailed(true); });
    const now = Date.now();
    const nextDay = setTimeout(() => setRevision(r => r + 1), nextUtcMidnight(now) - now);
    return () => { live = false; generation.current++; clearTimeout(nextDay); };
  }, [user?.id, revision]);

  useEffect(() => {
    if (tab !== 'history') return;
    let live = true;
    setTx(null);
    setHistoryFailed(false);
    api.cashier().then(r => { if (live) setTx(r.transactions); })
      .catch(() => { if (live) setHistoryFailed(true); });
    return () => { live = false; };
  }, [tab, user?.id, revision, claiming, spinning, claimingMission]);

  // The account or UTC day may have changed while a claim was in flight.
  // Read the new period from the server instead of applying an older result to it.
  const staleClaim = (started: number) => {
    if (started === generation.current) return false;
    setRevision(r => r + 1);
    void refreshUser();
    return true;
  };

  const claimDaily = async () => {
    if (!daily || daily.claimed || claiming) return;
    const started = generation.current;
    setClaiming(true);
    try {
      const res = await api.claimDaily();
      if (staleClaim(started)) return;
      sound.play('mission');
      setDaily(current => current && ({ ...current, claimed: true, amount: res.amount }));
      await refreshUser();
    } catch (e: any) { if (!staleClaim(started)) toast({ kind: 'error', title: 'Daily freebie', body: e.message }); } finally { setClaiming(false); }
  };

  const claim = async (m: Mission) => {
    if (claimingMission || !ready(m)) return;
    const started = generation.current;
    setClaimingMission(true);
    try {
      await api.claimMission(m.id);
      if (staleClaim(started)) return;
      sound.play('mission');
      setClaimedMission(m);
      setMissions(rows => rows.map(row => row.id === m.id ? { ...row, claimed: true } : row));
      await refreshUser();
    } catch (e: any) { if (!staleClaim(started)) toast({ kind: 'error', title: 'Cannot claim', body: e.message }); }
    finally { setClaimingMission(false); }
  };

  const doSpin = async () => {
    if (spinning || !daily?.wheel || daily.wheel.claimed) return;
    const started = generation.current;
    setSpinning(true);
    try {
      const res = await api.spin();
      if (staleClaim(started)) return;
      setDaily(current => current && ({ ...current, wheel: { ...current.wheel, claimed: true, amount: res.amount } }));
      setSpin(6 * 360 + wheelStop(res.index, daily.wheel.prizes.length));
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        await new Promise((r) => setTimeout(r, SPIN_MS));
      }
      if (staleClaim(started)) return;
      sound.play(res.amount ? 'win' : 'fold');
      if (res.amount) await refreshUser();
    } catch (e: any) { if (!staleClaim(started)) toast({ kind: 'error', title: 'Spin failed', body: e.message }); } finally { setSpinning(false); }
  };

  const xp = user?.xp ?? 0;
  const level = user?.vip_level ?? 1;
  const history = tx?.filter((t) => HISTORY_KINDS.includes(t.kind));
  const wheel = daily?.wheel;
  const readyCount = missions.filter(ready).length;

  return (
    <div className="pmx">
      <h2 className="ocean-store-title">Pass & Missions</h2>
      {loadFailed && <button className="pmx-btn pmx-ghost" onClick={() => setRevision(r => r + 1)}>Reload rewards</button>}
      <div className="pmx-head">
        <div className="pmx-stat"><span>OpenPlayers Pass</span><b>Level {level}</b><small>{n(xp)} XP</small></div>
        <div className="pmx-stat"><span>VIP points</span><b>{n(user?.vip_points ?? 0)}</b><small>Earned at the tables</small></div>
        <button type="button" className="pmx-stat pmx-gift" aria-live="polite" disabled={!daily || daily.claimed || claiming} onClick={claimDaily}>
          <span>Daily freebie</span>
          <b>{!daily ? (loadFailed ? 'Unavailable' : 'Checking…') : daily.claimed ? pm(daily.amount) : claiming ? 'Opening…' : "Open today's gift"}</b>
          <small>{daily?.claimed ? 'Claimed · Resets at 00:00 UTC' : '5 to 52.50 Play Money a day'}</small>
        </button>
      </div>

      <div className="pmx-tabs" role="tablist" aria-label="Pass & Missions">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>{label}{key === 'missions' && readyCount > 0 && <span className="pmx-tag"> {readyCount} ready</span>}</button>
        ))}
      </div>

      {tab === 'ggpass' && (
        <>
          <div className="pmx-grid">
            <section className="pmx-card pmx-promo">
              <img src="/assets/promo/freebie.webp" alt="" loading="lazy" />
              <h3>Daily missions</h3>
              <p>{readyCount ? 'You have rewards ready to claim.' : 'See your progress and the reward for each mission.'}</p>
              <button type="button" className="pmx-btn" onClick={() => setTab('missions')}>View missions</button>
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
        </>
      )}

      {tab === 'missions' && (
        <div className="pmx-grid pmx-grid-2">
          {claimedMission && <div className="pmx-claimed" role="status">Reward claimed · +{missionReward(claimedMission)}</div>}
          {[...missions].sort((a, b) => Number(ready(b)) - Number(ready(a))).map((m) => {
            const done = m.progress >= m.goal;
            return (
              <section key={m.id} className="pmx-card">
                <div className="pmx-row"><h3>{m.title}</h3><span className="pmx-tag">{m.reward_kind === 'TICKET' ? 'Ticket' : m.reward_kind === 'GEM' ? 'Gems' : 'Play Money'}</span></div>
                <p>{m.description}</p>
                <div className="pmx-bar"><i style={{ width: `${Math.min(100, (m.progress / m.goal) * 100)}%` }} /></div>
                <div className="pmx-row"><span>{n(m.progress)} / {n(m.goal)}</span><b className="pmx-gold">{missionReward(m)}</b></div>
                {done || m.claimed
                  ? <button type="button" className={'pmx-btn' + (m.claimed ? ' pmx-ghost' : '')} disabled={!!m.claimed || claimingMission} onClick={() => claim(m)}>{m.claimed ? 'Claimed' : 'Claim reward'}</button>
                  : <button type="button" className="pmx-btn pmx-ghost" onClick={() => navigate(isTournamentMission(m) ? '/tournaments' : '/?play=1')}>{isTournamentMission(m) ? 'See tournaments' : 'Play now'}</button>}
              </section>
            );
          })}
          {!missions.length && <p className="pmx-empty">No active missions.</p>}
        </div>
      )}

      {tab === 'wheel' && (
        <section className="pmx-card wheel-wrap pmx-wheel">
          {wheel && <div className="pmx-rotor">
            <div className="wheel" style={{ transform: `rotate(${spin}deg)` }}>
              {wheel.prizes.map((v, i) => {
                const ang = sliceCenter(i, wheel.prizes.length) * Math.PI / 180;
                return <div key={i} className="wheel-seg" style={{
                  left: `${50 + 37 * Math.sin(ang)}%`, top: `${50 - 37 * Math.cos(ang)}%`,
                  transform: `translate(-50%, -50%) rotate(${-spin}deg)`,
                }}>{n(v / 100)}</div>;
              })}
              <div className="wheel-center" aria-hidden="true">★</div>
            </div>
          </div>}
          <div className="pmx-wheel-side">
            <h3>Prize Wheel</h3>
            {wheel?.claimed && !spinning && <p role="status">{wheel.amount ? `Won ${pm(wheel.amount)} today` : 'No prize today'}</p>}
            <p>One free spin a day. Each of the eight outcomes is equally likely. Zero pays no Play Money.</p>
            <div className="pmx-row"><span>Your VIP points</span><b>{n(user?.vip_points ?? 0)}</b></div>
            {wheel && <div className="pmx-row"><span>Top prize</span><b className="pmx-gold">{pm(Math.max(...wheel.prizes))}</b></div>}
            <button type="button" className="pmx-btn" disabled={!wheel || spinning || wheel.claimed} onClick={doSpin}>
              {spinning ? 'Spinning…' : wheel?.claimed ? 'Next spin at 00:00 UTC' : 'Spin the wheel'}
            </button>
          </div>
        </section>
      )}

      {tab === 'history' && (
        <section className="pmx-card pmx-table">
          <table>
            <thead><tr><th>Reward</th><th>Amount</th></tr></thead>
            <tbody>
              {history?.map((t) => (
                <tr key={t.id}>
                  <td>{playName(t.memo)}<small>{localMinute(t.created_at)}</small></td>
                  <td className={t.amount >= 0 ? 'pmx-up' : 'pmx-down'}>{t.amount >= 0 ? '+' : ''}{walletAmount(t.currency, t.amount)} {unit(t.currency, t.amount)}</td>
                </tr>
              ))}
              {!history?.length && <tr><td colSpan={2} className="pmx-empty">{historyFailed ? 'History unavailable. Please try again.' : history ? 'No rewards history yet.' : 'Loading rewards…'}</td></tr>}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
