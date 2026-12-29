import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { PageShell, SubNav } from '../../components/PageShell';
import { AgeNotice } from '../../components/AgeNotice';
import { CREATOR_AVATAR, CREATOR_NAME } from '../../lib/creator';
import { sound } from '../../lib/sound';
import { useApp } from '../../lib/store';
import { playMoney } from '../../lib/tournamentMoney';
import { casinoSound, type Cue, type World } from '../audio/casinoSound';
import { FxCanvas, type FxHandle } from '../fx/FxCanvas';
import type { Emit } from '../fx/particles';
import { countUpMs, isCelebration, showsWin, winTier, type WinTier } from '../logic/win';
import { WORLDS } from '../worlds';
import { CountUp } from './CountUp';
import { WinBanner, type WinShown } from './WinBanner';
import '../casino.css';
import '../casino-tables.css';

export type StageHandle = Readonly<{
  /**
   * Shows a finished round: a win moment above the stake, a quiet line otherwise. Resolves when play can go on.
   * `anyPayout` also shows the amount, without the fanfare, when less than the stake came back.
   */
  finish: (r: Readonly<{ payout: number; stake: number; title?: string; cue?: Cue; anyPayout?: boolean }>) => Promise<WinTier>;
  burst: (e: Emit) => void;
  dismiss: () => void;
}>;

const TIER_INDEX: Readonly<Partial<Record<WinTier, 0 | 1 | 2 | 3>>> = Object.freeze({ win: 0, great: 1, big: 2, mega: 3 });
const COINS: Readonly<Partial<Record<WinTier, number>>> = Object.freeze({ win: 14, great: 34, big: 70, mega: 130 });
const HOLD_MS: Readonly<Partial<Record<WinTier, number>>> = Object.freeze({ back: 1800, win: 1300, great: 2100, big: 3900, mega: 5600 });
const TABLE_NAV = Object.freeze([
  { key: 'lobby', label: 'Lobby' }, { key: 'roulette', label: 'Roulette' }, { key: 'blackjack', label: 'Blackjack' }, { key: 'crash', label: 'Crash' },
  { key: 'baccarat', label: 'Baccarat' }, { key: 'dragontiger', label: 'Dragon Tiger' }, { key: 'sicbo', label: 'Sic Bo' },
]);
const TABLE_WORLDS: ReadonlySet<World> = new Set(['salon', 'orbit']);

function winCue(world: World, tier: WinTier): Cue {
  const large = tier === 'big' || tier === 'mega';
  if (TABLE_WORLDS.has(world)) return large ? 'win-big' : tier === 'great' ? 'win-medium' : 'win-small';
  return `${large ? 'big' : 'win'}-${world as Exclude<World, 'salon' | 'orbit'>}`;
}

type Props = Readonly<{
  world: World; name: string; title: string; subtitle: string; balance: number; rules: React.ReactNode; dock: React.ReactNode; children: React.ReactNode;
  back?: Readonly<{ label: string; to: string }>;
  /** Its place in the table-game menu; slots leave it out. */
  tab?: string;
  /** Spoken result of the last round. */
  status?: string;
}>;

/** The set every casino game plays on: scene, title with creator credit, balance, rules, effects and win moments. */
export const GameStage = forwardRef<StageHandle, Props>(function GameStage({ world, name, title, subtitle, balance, rules, dock, children, back, tab, status }, ref) {
  const { navigate } = useApp();
  const look = WORLDS[world];
  const fx = useRef<FxHandle>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [win, setWin] = useState<WinShown | null>(null);
  const [audible, setAudible] = useState(sound.enabled);
  const release = useRef<() => void>(() => {});
  const count = useRef(0);

  useEffect(() => casinoSound.theme(world), [world]);
  useEffect(() => sound.onChange(() => setAudible(sound.enabled)), []);
  const dismiss = useCallback(() => { release.current(); }, []);
  useEffect(() => () => release.current(), []);

  useImperativeHandle(ref, () => ({
    burst: (e) => fx.current?.burst(e),
    dismiss,
    finish: ({ payout, stake, title: words, cue, anyPayout = false }) => {
      release.current();
      const tier = winTier(payout, stake);
      const celebrate = isCelebration(tier);
      if (celebrate) casinoSound.play(cue ?? winCue(world, tier));
      else casinoSound.play(tier === 'back' ? 'push' : 'lose', { volume: 0.45 });
      if (!showsWin(tier, anyPayout)) return Promise.resolve(tier);
      if (tier === 'big' || tier === 'mega') casinoSound.play('coin-shower', { volume: 0.6, delay: 0.8 });
      count.current += 1;
      setWin({ id: count.current, tier, payout, stake, showStake: anyPayout, title: words ?? (celebrate ? look.words[TIER_INDEX[tier] ?? 0] : 'Winnings') });
      const coins = COINS[tier] ?? 0;
      if (celebrate) {
        fx.current?.burst({ kind: 'spark', x: 0.5, y: 0.45, count: coins });
        fx.current?.burst({ kind: 'coin', x: 0.5, y: 0.55, count: Math.round(coins / 2), angle: -90, spread: 110 });
        if (tier !== 'win') [0.08, 0.92].forEach((x) => fx.current?.burst({ kind: 'coin', x, y: 0.95, count: Math.round(coins / 3), angle: x < 0.5 ? -68 : -112, spread: 36, power: 1.25 }));
      }
      return new Promise((done) => {
        const timer = window.setTimeout(() => release.current(), Math.max(HOLD_MS[tier] ?? 0, countUpMs(tier) + 500));
        release.current = () => { window.clearTimeout(timer); release.current = () => {}; setWin(null); done(tier); };
      });
    },
  }), [dismiss, look, world]);

  const style = { '--cg-accent': look.accent, '--cg-deep': look.deep, '--cg-glow': look.glow } as React.CSSProperties;
  const openTable = (key: string) => navigate(key === 'lobby' ? '/casino' : `/casino?game=${key}`);
  return (
    <PageShell activeTop={name === 'slot' ? 'slots' : 'casino'} subnav={tab ? <SubNav items={[...TABLE_NAV]} active={tab} onChange={openTable} /> : undefined}>
    <div className="page cg-page">
      <section className={`cg cg-${world} cg-game-${name}`} style={style} aria-label={title}>
        <img className="cg-scene" src={look.scene} alt="" />
        <FxCanvas ambience={look.ambience} behind />
        <header className="cg-top">
          {back && <button type="button" className="cg-icon cg-back" onClick={() => navigate(back.to)} aria-label={back.label}><Icon d="M15 5l-7 7 7 7" /></button>}
          <div className="cg-title">
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
          <button type="button" className="cg-credit" onClick={() => navigate('/creators')} aria-label={`Created by ${CREATOR_NAME}. Open the Creators page`}>
            <img src={CREATOR_AVATAR} alt="" /><span><small>Created by</small><b>{CREATOR_NAME}</b></span>
          </button>
          <div className="cg-balance"><small>Play Money</small><CountUp value={balance} /></div>
          <button type="button" className="cg-icon" aria-pressed={audible} aria-label={audible ? 'Turn sound off' : 'Turn sound on'} onClick={() => sound.setEnabled(!sound.enabled)}>
            <Icon d={audible ? 'M4 9v6h4l5 4V5L8 9H4zM16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12' : 'M4 9v6h4l5 4V5L8 9H4zM17 9.5l5 5M22 9.5l-5 5'} />
          </button>
          <button type="button" className="cg-icon" aria-label={`${title} rules and payouts`} onClick={() => dialog.current?.showModal()}><Icon d="M12 17v-6M12 7.5v.01M12 21a9 9 0 100-18 9 9 0 000 18z" /></button>
        </header>
        <div className="cg-board">{children}</div>
        <FxCanvas ref={fx} />
        <WinBanner win={win} onDone={dismiss} />
        <footer className="cg-dock">{dock}</footer>
        <p className="cg-sr" role="status" aria-live="polite">{win ? `${win.title} ${playMoney(win.payout)}` : status}</p>
      </section>
      <AgeNotice />
      <dialog ref={dialog} className="cg-rules" style={style} aria-label={`${title} rules and payouts`} onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
        <div>
          <header><h2>{title}</h2><button type="button" className="cg-icon" aria-label="Close" onClick={() => dialog.current?.close()}><Icon d="M6 6l12 12M18 6L6 18" /></button></header>
          {rules}
          <p className="cg-rules-foot">Free Play Money game created by {CREATOR_NAME}. Every result is drawn by the server before anything moves on screen.</p>
        </div>
      </dialog>
    </div>
    </PageShell>
  );
});

function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
}
