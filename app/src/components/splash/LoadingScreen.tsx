import React, { useEffect, useRef, useState } from 'react';
import '../../loading-screen.css';
import { TAP_GUARD_MS, introSeen, markIntroSeen, swallowTapWithin, type GuardRect } from './introSession';

/** How long Dan's OpenPoker card stays up by default; Branding in the admin can change it. */
export const INTRO_READ_MS = 5000;
/** The logo reveal on black runs this long before the card fades in. */
export const LOGO_REVEAL_MS = 2200;
const FADE_OUT_MS = 450;
/** Screens at most this wide for their height (phones) are filled by the portrait card. */
export const FILL_TALL_MAX = 0.6;
/** Screens at least this wide for their height (16:10, 16:9) are filled by the wide card. */
export const FILL_WIDE_MIN = 1.45;
const REDUCED_MOTION = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** The animated wordmark carries the gold shine; reduced motion gets the still logo. */
const LOGO_IMAGE = REDUCED_MOTION ? '/assets/brand/openplayers-wordmark.png' : '/assets/brand/openplayers-wordmark.webp';
/** Dan's card: who built OpenPlayers and the OpenPoker project behind it. */
export const CARD_IMAGE = '/assets/brand/openpoker-intro-card.webp';

type Phase = 'logo' | 'card' | 'leaving';

/**
 * Pick the card for the screen's shape (width / height). It fills the screen edge to edge only when its shape is
 * close to the screen's: the portrait card on phones, the wide card on 16:10 and 16:9 screens. Anything else
 * (a portrait tablet, a 4:3 screen, a wide screen with no wide card) shows the closer card whole, so nothing is cut away.
 */
export function pickCard(card: string, cardWide: string, aspect: number): { readonly src: string; readonly fill: boolean } {
  if (aspect <= FILL_TALL_MAX) return { src: card, fill: true };
  if (cardWide && aspect >= FILL_WIDE_MIN) return { src: cardWide, fill: true };
  return { src: cardWide && aspect >= 1 ? cardWide : card, fill: false };
}
function browserStore(name: 'localStorage' | 'sessionStorage') {
  try { return typeof window === 'undefined' ? null : window[name]; } catch { return null; }
}
const screenAspect = () => typeof window === 'undefined' ? 0.46 : innerWidth / Math.max(1, innerHeight);

/** Startup: the OpenPlayers logo on black, then Dan's OpenPoker card, then a plain fade into the app. */
export function LoadingScreen({ ready, entered = false, bypass = false, card = CARD_IMAGE, cardWide = '', cardMs = INTRO_READ_MS, children }: { readonly ready: boolean; readonly entered?: boolean; readonly bypass?: boolean; readonly card?: string; readonly cardWide?: string; readonly cardMs?: number; readonly children: React.ReactNode }) {
  const [phase, setPhase] = useState<Phase>('logo');
  /** The admin's card can arrive while the logo plays; the card shown is fixed once it appears. */
  const latest = useRef({ card: pickCard(card, cardWide, 0), cardMs });
  latest.current = { card: pickCard(card, cardWide, screenAspect()), cardMs };
  const [shown, setShown] = useState(latest.current);
  const [read, setRead] = useState(false);
  const [cardFailed, setCardFailed] = useState(false);
  const [done, setDone] = useState(bypass);
  /** Read once at startup so remembering this visit never cuts its own intro short. */
  const [cardSeen] = useState(() => introSeen(browserStore('localStorage')) || introSeen(browserStore('sessionStorage')));
  /** Whether the player tapped the card away; an automatic exit guards against a late tap. */
  const tapped = useRef(false);
  /** Where "Tap to continue" sat when the card left on its own. */
  const skipRect = useRef<GuardRect | null>(null);
  const keepSkipRect = (el: HTMLButtonElement | null) => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    skipRect.current = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  };

  useEffect(() => {
    if (bypass) { setDone(true); return; }
    if (cardSeen) return;
    const timer = window.setTimeout(() => { setShown(latest.current); setPhase('card'); }, LOGO_REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [bypass, cardSeen]);

  useEffect(() => {
    if (cardSeen && ready) setDone(true);
  }, [cardSeen, ready]);

  // A new guest can enter straight from the sign-in screen without a poster.
  // Remember successful entry too. Keep the tab fallback for restricted browsers.
  useEffect(() => {
    if (!ready || !entered) return;
    markIntroSeen(browserStore('localStorage'));
    markIntroSeen(browserStore('sessionStorage'));
  }, [ready, entered]);

  useEffect(() => {
    if (phase !== 'card') return;
    const timer = window.setTimeout(() => setRead(true), shown.cardMs);
    return () => window.clearTimeout(timer);
  }, [phase, shown.cardMs]);

  useEffect(() => {
    if (read && ready && phase === 'card') setPhase('leaving');
  }, [read, ready, phase]);

  useEffect(() => {
    if (phase !== 'leaving') return;
    const timer = window.setTimeout(() => setDone(true), REDUCED_MOTION ? 0 : FADE_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // The card left on its own: a tap aimed at "Tap to continue" must not land on the app underneath.
  useEffect(() => {
    const rect = skipRect.current;
    if (!done || bypass || cardSeen || tapped.current || !rect) return;
    const release = swallowTapWithin(document, rect);
    const timer = window.setTimeout(release, TAP_GUARD_MS);
    return () => { window.clearTimeout(timer); release(); };
  }, [done, bypass, cardSeen]);

  const skip = () => { if (ready && phase !== 'leaving') { tapped.current = true; setPhase('leaving'); } };

  return <>
    <div className="ls-content" inert={!done && !bypass} aria-hidden={!done && !bypass ? true : undefined}>{children}</div>
    {!done && !bypass && <div className={`ls ls--${phase}`} role="status" aria-label="Introducing OpenPlayers" onClick={skip}>
      <div className="ls-logo" aria-hidden={phase !== 'logo'}>
        <img src={LOGO_IMAGE} alt="OpenPlayers" />
        <span className="ls-rule" aria-hidden="true" />
        <p className="ls-tag">Play-money poker room</p>
      </div>
      {phase !== 'logo' && (cardFailed
        ? <p className="ls-fallback">OpenPoker<br />Built by DansiDanutz</p>
        : <img className={`ls-card${shown.card.fill ? '' : ' ls-card--whole'}`} src={shown.card.src} alt="Hi, I'm Dan. Let me introduce you to OpenPoker, the project behind OpenPlayers. Built by DansiDanutz." onError={() => setCardFailed(true)} />)}
      {(read || cardSeen) && !ready && <div className="ls-progress"><progress aria-label="Connecting to OpenPlayers" /><span>Connecting to OpenPlayers…</span></div>}
      {ready && phase !== 'leaving' && <button type="button" className="ls-skip" ref={keepSkipRect} onClick={skip}>Skip intro</button>}
    </div>}
  </>;
}
