// Phone lobby helpers: the game-type list and the tournament row clock. Free of React so Node can test it.
import { freerollWithoutPool, listedPrizePool } from './tournamentPrizes.ts';
import type { TournamentLike } from './tournamentFilters';

const MINUTE_MS = 60_000;
/** At or above this many minutes a countdown reads "145 min(s)" instead of mm:ss. */
const LONG_COUNTDOWN_MIN = 100;

/** One row of the phone Poker list: a lobby tab with its icon and the perk badge it really has. */
export type MobileGame = {
  readonly key: string;
  readonly label: string;
  readonly icon: 'aof' | 'holdem' | 'plo' | 'short' | 'rush' | 'spin';
  readonly perk: string;
  /** Server `game` ids this row counts; mirrors TAB_GAMES in lobbyFilters.ts. */
  readonly games: readonly string[];
};

export const MOBILE_GAMES: readonly MobileGame[] = Object.freeze([
  { key: 'aof', label: 'All-in or Fold', icon: 'aof', perk: 'Fold or All-in', games: ['aof'] },
  { key: 'holdem', label: "Hold'em", icon: 'holdem', perk: 'Bad Beat Jackpot', games: ['holdem'] },
  { key: 'plo', label: 'PLO', icon: 'plo', perk: 'Bad Beat Jackpot', games: ['omaha', 'omaha5', 'omaha6'] },
  { key: 'short', label: 'Short Deck', icon: 'short', perk: 'Flush beats full house', games: ['shortdeck'] },
  { key: 'rush', label: 'Fast Fold', icon: 'rush', perk: 'Cash Drops', games: ['rush', 'rushplo'] },
  { key: 'spin', label: 'Jackpot SNG', icon: 'spin', perk: 'Up to 20,000x', games: ['spingold'] },
]);

type SeatedTable = { readonly game: string; readonly players: number; readonly bots?: number };

/** Seated players per phone game row, from the live lobby tables. Capture-gated formats have no row. */
export function gameSummaries(tables: readonly SeatedTable[]): { key: string; players: number; bots: number }[] {
  return MOBILE_GAMES.map((g) => ({
    key: g.key,
    bots: tables.reduce((sum, t) => sum + (g.games.includes(t.game) ? t.bots || 0 : 0), 0),
    players: tables.reduce((sum, t) => sum + (g.games.includes(t.game) ? Number(t.players) || 0 : 0), 0),
  }));
}

export type EventClock = {
  readonly tone: 'reg' | 'late' | 'run' | 'done';
  readonly label: string;
  readonly caption: string;
  readonly value: string;
};

function countdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  if (min >= LONG_COUNTDOWN_MIN) return `${min} min(s)`;
  return `${String(min).padStart(2, '0')}:${String(totalSec % 60).padStart(2, '0')}`;
}

/** The left box of a phone tournament row: what phase it is in and how long until that phase ends. */
export function eventClock(t: TournamentLike, nowMs: number): EventClock {
  const start = Date.parse(t.start_at);
  if (t.status === 'registering') return { tone: 'reg', label: 'Registering', caption: 'Starts in', value: countdown(start - nowMs) };
  if (t.status !== 'running') return { tone: 'done', label: 'Finished', caption: '', value: '' };
  // Same late-reg rule as phaseOf in tournamentFilters.ts.
  const lateEnd = t.entry_closes_at || t.registration_closed_at || (start + (Number(t.late_reg) || 0) * MINUTE_MS);
  if (!t.itm_closed && Number.isFinite(start) && nowMs < lateEnd) return { tone: 'late', label: 'Late reg', caption: 'Ends in', value: countdown(lateEnd - nowMs) };
  return { tone: 'run', label: 'Running', caption: '', value: '' };
}

type PrizeSource = {
  readonly payout_curve?: string | null;
  readonly status?: string | null;
  readonly mode?: string | null;
  readonly gtd?: number | null;
  readonly entrants?: number | null;
  readonly buyin?: number | null;
  readonly fee?: number | null;
  readonly chip_economy?: number | boolean | null;
  readonly bounty?: number | null;
  readonly prizePool?: number | null;
  readonly ruleset?: string | null;
};

/**
 * What a phone tournament row's prize box shows. Satellites pay seats; Cash Chip events
 * pay their chip pool; everything else pays its pool, the guarantee or the collected
 * entries (the server's prizePoolOf). An event with no prize money says so instead of
 * claiming a ticket.
 */
export type PrizeShown =
  | { readonly kind: 'ticket' }
  | { readonly kind: 'chips'; readonly amount: number }
  | { readonly kind: 'money'; readonly amount: number }
  | { readonly kind: 'none' };

export function prizeShown(t: PrizeSource): PrizeShown {
  // A cancelled event has no prizes left to win, whatever guarantee or ticket its row still carries.
  if (t.status === 'cancelled') return { kind: 'none' };
  const entrants = Number(t.entrants) || 0;
  if (t.chip_economy) {
    const amount = Number(t.prizePool ?? entrants * (Number(t.buyin) || 0)) || 0;
    return freerollWithoutPool(t, amount) ? { kind: 'none' } : { kind: 'chips', amount };
  }
  if (String(t.mode || '').toUpperCase() === 'SATELLITE') return { kind: 'ticket' };
  // Standard events include fees in their pool. GG events reserve fees and bounties separately.
  const pool = t.payout_curve === 'gg' || t.ruleset === 'play_short_deck_pko'
    ? listedPrizePool(t)
    : t.prizePool != null ? Number(t.prizePool) : Math.max(Number(t.gtd) || 0, entrants * ((Number(t.buyin) || 0) + (Number(t.fee) || 0)));
  return pool > 0 ? { kind: 'money', amount: pool } : { kind: 'none' };
}

/** Preserve the schedule order within each section of the phone lobby. */
export function mobileEventOrder<T extends {status: string}>(rows: readonly T[]): T[] {
  return [...rows.filter(t => t.status === 'running'), ...rows.filter(t => t.status === 'registering'),
    ...rows.filter(t => t.status !== 'running' && t.status !== 'registering')];
}
