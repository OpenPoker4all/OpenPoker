// How a result is celebrated. Getting back no more than the stake gets no fanfare; a game may still show the amount.

export type WinTier = 'none' | 'back' | 'win' | 'great' | 'big' | 'mega';

const GREAT_AT = 5;
const BIG_AT = 15;
const MEGA_AT = 40;

export function winTier(payout: number, stake: number): WinTier {
  if (!(payout > 0)) return 'none';
  if (payout <= stake) return 'back';
  const ratio = payout / Math.max(1, stake);
  if (ratio >= MEGA_AT) return 'mega';
  if (ratio >= BIG_AT) return 'big';
  return ratio >= GREAT_AT ? 'great' : 'win';
}

export const isCelebration = (tier: WinTier): boolean => tier !== 'none' && tier !== 'back';
/** Whether the win pop-up opens. `anyPayout` opens it for a payout at or below the stake too. */
export const showsWin = (tier: WinTier, anyPayout: boolean): boolean => isCelebration(tier) || (anyPayout && tier === 'back');

const COUNT_MS: Readonly<Record<WinTier, number>> = Object.freeze({ none: 0, back: 250, win: 700, great: 1400, big: 2800, mega: 4200 });
export const countUpMs = (tier: WinTier): number => COUNT_MS[tier];

/** The amount shown at `progress` (0..1): starts fast, settles gently, ends exactly on `to`. */
export function countUpAt(from: number, to: number, progress: number): number {
  if (progress >= 1) return to;
  const p = Math.max(0, progress);
  return Math.round(from + (to - from) * (1 - (1 - p) ** 3));
}
