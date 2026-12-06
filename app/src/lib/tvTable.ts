import { appLocale } from './appLocale.ts';
// OpenPlayers.TV tiles on the home page: the shape /api/tv sends (server/tv.js) and the small
// layout and label helpers the live mini-table uses.

export type TvSeat =
  | { seat: number; empty: true }
  | {
      seat: number; empty?: false; nick: string; avatar: string; country: string;
      stack: number; bet: number; folded: boolean; allIn: boolean; inHand: boolean; sittingOut: boolean;
      cards: string[]; lastAction: string | null; winAmount: number;
    };

export type TvTable = {
  id: string; name: string; kind: 'cash' | 'tournament'; event: string | null;
  game: string; sb: number; bb: number; ante: number; seats: number;
  handNo: number; street: string; board: string[]; pot: number;
  button: number | null; actor: number | null; players: TvSeat[];
};

const RIM_X = 41;
const RIM_Y = 36;
const BET_X = 25;
const BET_Y = 20;

/**
 * Where seat `index` of `seats` sits on the oval, in percent of the felt: seat 0 at the bottom
 * centre, then clockwise as players see it. `bet` gives the spot for that seat's chips, nearer
 * the middle.
 */
export function seatSpot(index: number, seats: number, bet = false): { x: number; y: number } {
  const n = Math.max(2, seats);
  const a = Math.PI / 2 + (index * 2 * Math.PI) / n;
  const rx = bet ? BET_X : RIM_X;
  const ry = bet ? BET_Y : RIM_Y;
  return { x: round(50 + rx * Math.cos(a)), y: round(50 + ry * Math.sin(a)) };
}

function round(v: number): number {
  return Math.round(v * 10) / 10;
}

/** Cash tables count cents and show dollars; tournament tables show whole chips. */
export function tvAmount(kind: TvTable['kind'], raw: number): string {
  const v = Number(raw) || 0;
  if (kind === 'cash') {
    const d = v / 100;
    if (d >= 10_000) return `$${(d / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    // Small amounts keep cents, like the lobby ($0.50/$1.00); larger ones drop them.
    return '$' + d.toLocaleString(appLocale(), d < 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
  }
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 10_000) return `${(v / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return v.toLocaleString(appLocale());
}

const STREET_LABEL: Record<string, string> = {
  preflop: 'Pre-flop', flop: 'Flop', turn: 'Turn', river: 'River', showdown: 'Showdown', ended: 'Hand over', idle: 'Next hand',
};

/** The line under the table name: "Flop · Pot $9", or "Next hand" between hands. */
export function tvStatus(t: Pick<TvTable, 'kind' | 'street' | 'pot'>): string {
  const label = STREET_LABEL[t.street] || 'Live';
  return t.pot > 0 && t.street !== 'idle' ? `${label} · Pot ${tvAmount(t.kind, t.pot)}` : label;
}
