import { ProtectedImage } from '../BrowserSurface';
import React, { useEffect, useState } from 'react';
import { useApp } from '../../lib/store';
import { loadSlotGames, loadWinners, type WinnerRow } from '../../lib/slotGames';
import { slotsWording } from '../../lib/casinoHub';
import { WinnersTicker } from '../WinnersTicker';
import { CASINO_GAMES } from './casinoGames';
import { CASINO_ART } from '../../lib/promoArt';

const KIND_LABEL: Record<string, string> = { slots: 'Slots', roulette: 'Roulette', crash_win: 'Crash', blackjack: 'Blackjack' };

/** Phone Casino tab, in the mobile lobby: hero, one row per game, then today's wins and the slots catalogue. */
/** `top` (the access banner, the Gamingo lobby) sits inside the same scroll as the casino list, so the whole page scrolls. */
export function MobileCasino({ top }: { readonly top?: React.ReactNode } = {}) {
  const { navigate } = useApp();
  const [winners, setWinners] = useState<WinnerRow[]>([]);
  const [slotCount, setSlotCount] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadWinners(10).then((feed) => { if (!cancelled) setWinners(feed.winners); }).catch(() => {});
    loadSlotGames().then((games) => { if (!cancelled) setSlotCount(games.length); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return (
    <div className="mc">
      {top}
      <div className="mc-hero">
        <ProtectedImage src="/assets/ui/casino-games/hero-slots.webp" alt="" />
        <span><small>Play-money casino</small><b>Pick a game.<br />Take a seat.</b><em>18+ · chips have no cash value</em></span>
      </div>
      <h1 className="sr-only">Casino</h1>
      {CASINO_GAMES.map((g) => (
        <button key={g.key} type="button" className="mc-row" onClick={() => navigate(g.route)}>
          <span className="mc-art">
            <ProtectedImage src={CASINO_ART[g.key as keyof typeof CASINO_ART]} alt="" width={1200} height={800} loading="lazy" decoding="async" />
          </span>
          <span className="mc-copy">
            <b>{g.name}</b>
            <small>{g.desc}</small>
            <span className="mc-tags">{g.tags.map((tag) => <i key={tag}>{tag}</i>)}</span>
            <i className="mc-pill">Play now</i>
          </span>
        </button>
      ))}
      <WinnersTicker winners={winners} labelFor={(w) => KIND_LABEL[w.kind] || w.memo} empty="No casino wins yet today." />
      <button type="button" className="mc-feature" onClick={() => navigate('/slots')}>
        <ProtectedImage src="/assets/slots/wild-jungle.svg" alt="" />
        <span>
          <small>Only on OpenPlayers</small>
          <b>{slotsWording(slotCount).title}</b>
          <em>Wilds, wheels and clover cash — all playable now.</em>
          <i>Browse slots →</i>
        </span>
      </button>
    </div>
  );
}
