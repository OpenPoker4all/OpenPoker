import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { User } from '../lib/api';
import { sound } from '../lib/sound';
import { Avatar } from './Avatar';
import { WaitlistChip } from './WaitlistChip';
import { GAME_TAB_EMBLEM } from '../lib/menuArt';
import { GameWordmark } from './GameWordmark';
import { playMoney } from '../lib/tournamentMoney';


/** Counts a jackpot up on first paint and eases to new values; static under reduced motion. */
function useCountUp(target: number, ms = 1300) {
  const [value, setValue] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      from.current = target; setValue(target); return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      // A frame timestamp can predate start; clamp so the count never dips below its origin.
      const p = Math.min(1, Math.max(0, (now - start) / ms));
      const eased = 1 - Math.pow(1 - p, 3);
      setValue(a + (target - a) * eased);
      if (p < 1) raf = requestAnimationFrame(tick); else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return value;
}

export function AppHeader({ online, jackpot, user, activeTop = 'poker' }: { online: number; jackpot: number; user: User | null; activeTop?: string }) {
  const { navigate, brand } = useApp();
  const jackpotShown = useCountUp(jackpot);
  const go = (to: string) => { sound.play('click', { volume: .5 }); navigate(to); };
  // Each top tab carries its 3D emblem (art 5); desktop CSS shows it from 1321px up.
  const tab = (key: string, label: string, to: string, emblem: string) => (
    <button className={activeTop === key ? 'active' : ''} aria-current={activeTop === key ? 'page' : undefined} onClick={() => go(to)}>
      <img className="topnav-emblem" src={`/assets/ui/emblems/emblem-${emblem}.webp`} alt="" />{label}
    </button>
  );
  return (
    <div className="app-header">
      <button type="button" className="brand-logo-btn" aria-label="OpenPlayers home" onClick={() => go('/')}>
        <img className="brand-logo" src={brand.logo} alt="OpenPlayers" />
      </button>
      <nav className="topnav">
        {tab('poker', 'Poker', '/', 'holdem')}
        <span className="sep" />
        {tab('tournaments', 'Tournaments', '/tournaments', 'trophy')}
        <span className="sep" />
        {tab('organizers', 'Organizers', '/organizers', 'crown')}
        <span className="sep" />
        {tab('slots', 'Slots', '/slots', 'slots')}
        <span className="sep" />
        {tab('casino', 'Casino', '/casino', 'roulette')}
      </nav>
      <button type="button" className="jackpot-banner" onClick={() => go('/tournaments')} title="Bad Beat Jackpot (Play Money, house-funded)" aria-label="Bad Beat Jackpot (Play Money, house-funded)">
        <div className="jackpot-label"><b>BAD BEAT</b><span>JACKPOT</span></div>
        <div className="jackpot-amount">{playMoney(Math.round(jackpotShown))}</div>
      </button>
      {user && <WaitlistChip />}
      <button type="button" className="account-block" onClick={() => { sound.play('click', { volume: .4 }); window.dispatchEvent(new Event('gg:quickmenu')); }} title="Account" aria-label="Account menu">
        <div className="avatar-ring">
          <div className="inner">
            <Avatar name={user?.nick || 'Guest'} src={user?.avatar} size={54} />
          </div>
          <span className="vip-badge">{user?.vip_level ?? 1}</span>
        </div>
        <div className="account-name">{user?.nick || 'Guest'}</div>
      </button>
    </div>
  );
}

type GameTab = { key: string; label: string };

// Each game mode is a 3D emblem beside its lettered logo on the desktop (GameWordmark) and a text
// label on the phone; the selected one glows red (game-tabs.css).
const TABS: readonly GameTab[] = [
  { key: 'home', label: 'Home' },
  { key: 'aof', label: 'All-in or Fold' },
  { key: 'rush', label: 'Fast Fold' },
  { key: 'holdem', label: "Hold'em" },
  { key: 'plo', label: 'PLO' },
  { key: 'short', label: 'Short Deck' },
  { key: 'spin', label: 'Jackpot SNG' },
  { key: 'battle', label: 'Battle Royale' },
];

export function GameTabs({ active, onChange }: { active: string; onChange: (key: string) => void }) {
  return (
    <div className="game-tabs">
      {TABS.map((t) => (
        <button
          key={t.key}
          type="button"
          className={'mode-tab' + (active === t.key ? ' active' : '')}
          aria-pressed={active === t.key}
          aria-label={t.label}
          onClick={() => { sound.play('click', { volume: .5 }); onChange(t.key); }}
        >
          <img className="mode-tab-emblem" src={GAME_TAB_EMBLEM[t.key]} alt="" />
          <GameWordmark game={t.key} />
          <span className="mode-tab-label">{t.label}</span>
        </button>
      ))}
    </div>
  );
}
