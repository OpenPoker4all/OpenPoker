import { prizeAmount } from './tournamentPrizes.ts';
import { appLocale } from './appLocale.ts';
type PayoutRow = { place: number; amount: number; ticket?: string };
type LobbyPlayer = { rank: number; id: number | string; nick: string; stack: number; country?: string; finished?: boolean };

export type BreakLeaderboardRow = {
  rank: number;
  id: number | string;
  nick: string;
  country: string;
  chips: string;
  bbs: string;
  award: string;
};

const TOP_ROWS = 10;

/** One decimal place for big blinds, dropped when it is a whole number: "224.8 BB", "25 BB". */
function bigBlinds(stack: number, bb: number): string {
  if (!(bb > 0)) return '';
  return `${Number((stack / bb).toFixed(1)).toLocaleString(appLocale())} BB`;
}

/** What a place pays right now, with "+ Bounty" in bounty events; "—" outside the money. */
function awardText(row: PayoutRow | undefined, amount: (value: number) => string, bounty: boolean): string {
  const prize = row ? (row.ticket ? `${row.ticket} ticket` : amount(Number(row.amount) || 0)) : '';
  if (bounty) return prize ? `${prize} + Bounty` : 'Bounty';
  return prize || '—';
}

/** The chip leaders shown in the break popup: top ten players still in, by rank. */
export function breakLeaderboardRows({ players, payouts, bb, walletKind, formatMoney, bounty = false }: {
  players: readonly LobbyPlayer[];
  payouts: readonly PayoutRow[];
  bb: number;
  walletKind: string | undefined;
  formatMoney: (amount: number) => string;
  bounty?: boolean;
}): BreakLeaderboardRow[] {
  const amount = (value: number) => prizeAmount(value, walletKind, formatMoney);
  return players
    .filter((p) => !p.finished && Number(p.stack) > 0)
    .slice()
    .sort((a, b) => a.rank - b.rank)
    .slice(0, TOP_ROWS)
    .map((p) => ({
      rank: p.rank,
      id: p.id,
      nick: p.nick,
      country: p.country || '',
      chips: Number(p.stack).toLocaleString(appLocale()),
      bbs: bigBlinds(Number(p.stack), bb),
      award: awardText(payouts.find((row) => row.place === p.rank), amount, bounty),
    }));
}
