import { ProtectedImage } from '../BrowserSurface';
import React, { useEffect, useState } from 'react';
import { useApp } from '../../lib/store';
import { loadSlotGames, loadWinners, type SlotGame, type WinnerRow } from '../../lib/slotGames';
import { slotArt } from '../../lib/slotArt';
import { CREATOR_AVATAR, CREATOR_NAME } from '../../lib/creator';
import '../../casino/mobile-lobby.css';
import { slotsWording } from '../../lib/casinoHub';
import { WinnersTicker } from '../WinnersTicker';
import { CASINO_GAMES } from './casinoGames';
import { CASINO_ART, PROMO_ART } from '../../lib/promoArt';

const KIND_LABEL: Record<string, string> = { slots: 'Slots', roulette: 'Roulette', crash_win: 'Crash', blackjack: 'Blackjack' };

/** Phone Casino tab, in the mobile lobby: hero, one row per game, then today's wins and the slots catalogue. */
/** `top` (the access banner, the Gamingo lobby) sits inside the same scroll as the casino list, so the whole page scrolls. */
export function MobileCasino({ top }: { readonly top?: React.ReactNode } = {}) {
  const { navigate } = useApp();
  const [winners, setWinners] = useState<WinnerRow[]>([]);
  const [slots, setSlots] = useState<readonly SlotGame[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadWinners(10).then((feed) => { if (!cancelled) setWinners(feed.winners); }).catch(() => {});
    loadSlotGames().then((games) => { if (!cancelled) setSlots(games); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  return (
    <div className="mc">
      {top}
      <div className="mc-hero">
        <ProtectedImage src={PROMO_ART.casinoSlots} alt="" />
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
      <section className="mc-slots" aria-labelledby="mc-slots-title">
        <header>
          <h2 id="mc-slots-title">{slotsWording(slots?.length ?? null).title}</h2>
          <button type="button" onClick={() => navigate('/slots')}>All slots</button>
        </header>
        <div>
          {(slots ?? []).map((g) => (
            <button key={g.id} type="button" className="mc-slot" onClick={() => navigate(`/slots/${g.id}`)}>
              <ProtectedImage src={slotArt(g.id).src} alt="" loading="lazy" decoding="async" />
              <b>{g.name}</b>
            </button>
          ))}
        </div>
      </section>
      <button type="button" className="mc-credit" onClick={() => navigate('/creators')}>
        <ProtectedImage src={CREATOR_AVATAR} alt="" width={28} height={28} />
        <span>Every game here is created by <b>{CREATOR_NAME}</b></span>
      </button>
    </div>
  );
}
