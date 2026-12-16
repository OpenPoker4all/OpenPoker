// Wordless 3D promotion art (art 8a–8l, plus 7a for Daily Freebie). Pages draw the titles as live text.

const PROMOS = '/assets/ui/promos';

export const PROMO_ART = Object.freeze({
  casinoSlots: '/assets/ui/casino-games/hero-slots.webp',
  casinoCrash: '/assets/ui/casino-games/hero-crash.webp',
  casinoFreebie: '/assets/ui/casino-games/hero-freebie.webp',
  flipout: `${PROMOS}/promo-flipout.webp`,
  wheel: `${PROMOS}/promo-wheel.webp`,
  wheelPlatinum: `${PROMOS}/promo-wheel-platinum.webp`,
  care: `${PROMOS}/promo-care.webp`,
  ocean: `${PROMOS}/promo-ocean.webp`,
  leaderboard: `${PROMOS}/promo-leaderboard.webp`,
  battle: `${PROMOS}/promo-battle.webp`,
  welcome: `${PROMOS}/promo-welcome.webp`,
  freeroll: `${PROMOS}/promo-freeroll.webp`,
  allin: `${PROMOS}/promo-allin.webp`,
  casino: `${PROMOS}/promo-casino.webp`,
  fastfold: `${PROMOS}/promo-fastfold.webp`,
  freebie: '/assets/ui/creatives/foryou-freebie.webp',
});

const CASINO_GAMES = '/assets/ui/casino-games';

/** Original casino tile art (see docs/original-casino-art.md); names stay live text. */
export const CASINO_ART = Object.freeze({
  roulette: `${CASINO_GAMES}/casino-roulette.webp`,
  blackjack: `${CASINO_GAMES}/casino-blackjack.webp`,
  crash: `${CASINO_GAMES}/casino-crash.webp`,
  baccarat: `${CASINO_GAMES}/casino-baccarat.webp`,
  dragontiger: `${CASINO_GAMES}/casino-dragontiger.webp`,
  sicbo: `${CASINO_GAMES}/casino-sicbo.webp`,
  holdem: `${CASINO_GAMES}/casino-holdem.webp`,
  slots: `${CASINO_GAMES}/casino-slots.webp`,
});
