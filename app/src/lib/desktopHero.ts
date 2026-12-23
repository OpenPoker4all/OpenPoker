// The desktop home hero: a carousel of campaigns instead of one static banner. Every picture is
// wordless OpenPlayers art with room on the left; every word on a slide is live text.

import type { HomeTarget } from './homeContent';

export type DesktopHeroSlide = {
  key: string;
  art: string;
  /** How the art fills the frame; `contain` keeps a tall picture whole on the right. */
  fit: 'cover' | 'contain';
  /** Frame colour behind `contain` art, matched to the picture's edges. */
  bg?: string;
  kicker: string;
  /** Lines of the headline. */
  title: readonly string[];
  sub: string;
  cta: string;
  /** A small live chip at the top right ("Ends in 25 days"). */
  chip?: string;
  target: HomeTarget;
};

/** How long a slide stays before the hero moves on by itself. */
export const DESKTOP_HERO_INTERVAL_MS = 7000;

type Live = { month: string; ends: string; jackpot: string };

export function desktopHeroSlides({ month, ends, jackpot }: Live): readonly DesktopHeroSlide[] {
  return [
    {
      key: 'chip-rush', art: '/assets/ui/creatives/hero-november.webp', fit: 'cover',
      kicker: 'OpenPlayers · Play money', title: [month, 'Chip Rush'], sub: 'Freerolls & guarantees all month',
      cta: 'See tournaments', chip: ends, target: { route: '/tournaments' },
    },
    {
      key: 'bad-beat', art: '/assets/ui/creatives/cash-badbeat.webp', fit: 'cover',
      kicker: 'Bad Beat Jackpot', title: [jackpot], sub: 'Play Money, house-funded. Lose with quad 8s or better and the table shares it',
      cta: "Play Hold'em", target: { tab: 'holdem' },
    },
    {
      key: 'freerolls', art: '/assets/tournaments/hero-daily-freeroll.webp', fit: 'contain', bg: '#1b0a24',
      kicker: 'Every day', title: ['Daily', 'Freerolls'], sub: 'No buy-in. Play Money prizes, every single day.',
      cta: 'Find a freeroll', target: { route: '/tournaments' },
    },
    {
      key: 'holdem', art: '/assets/ui/creatives/cash-holdem.webp', fit: 'cover',
      kicker: 'Cash games', title: ["No-Limit", "Hold'em"], sub: 'Tables running around the clock',
      cta: 'Take a seat', target: { tab: 'holdem' },
    },
    {
      key: 'plo', art: '/assets/ui/creatives/cash-plo.webp', fit: 'cover',
      kicker: 'Cash games', title: ['Pot-Limit', 'Omaha'], sub: 'Four cards. Bigger pots.',
      cta: 'Play PLO', target: { tab: 'plo' },
    },
    {
      key: 'rewards', art: '/assets/ocean/dangg-rewards-banner.webp', fit: 'cover',
      kicker: 'OpenPlayers Rewards', title: ['Fish to', 'Shark'], sub: 'Climb eight levels and earn more back at every step',
      cta: 'See my level', target: { route: '/ocean' },
    },
  ];
}

/**
 * The slide nearest the scroller's position: slides sit `stride` pixels apart, so the index is
 * the rounded ratio, kept inside the list.
 */
export function slideAt(scrollLeft: number, stride: number, count: number): number {
  if (count <= 0 || !(stride > 0)) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(scrollLeft / stride)));
}
