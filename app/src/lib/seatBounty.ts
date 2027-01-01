import { appLocale } from './appLocale.ts';
type SeatLike = { empty?: boolean; bounty?: number };

/**
 * The bounty plaque on a knockout seat: the player's current bounty, or null when there is none.
 * Play Money shows whole chips; other wallets use `formatMoney` (the app's `money`).
 */
export function seatBountyLabel(seat: SeatLike, walletKind: string | undefined, formatMoney: (cents: number) => string): string | null {
  const bounty = Number(seat.bounty);
  if (seat.empty || !Number.isFinite(bounty) || bounty <= 0) return null;
  return walletKind === 'play_money' ? Math.round(bounty).toLocaleString(appLocale()) : formatMoney(bounty);
}

type BountyEvent = { bustedNick?: string; winnerId?: string | number; amount?: number; bountyAdd?: number; mystery?: boolean };
export type PkoSeatKnockout = { winnerId: string | number; cashLabel: string; bountyAdd: number; cash: number; knockouts: string[] };

/**
 * A progressive (PKO) knockout, shown on the winner's seat the way GG does: their plaque grows by
 * `bountyAdd` and the cash half floats up from it. Null for Mystery and fixed bounties, which keep
 * the centred reveal.
 */
export function pkoSeatKnockout(evt: BountyEvent, walletKind: string | undefined, formatMoney: (cents: number) => string, previous?: PkoSeatKnockout): PkoSeatKnockout | null {
  const add = Number(evt.bountyAdd);
  if (evt.mystery || evt.winnerId == null || !(add > 0)) return null;
  // Combine gains still being displayed for this winner before formatting the amount.
  const prior = previous?.winnerId === evt.winnerId ? previous : undefined;
  const cash = (prior?.cash ?? 0) + Math.max(0, Number(evt.amount) || 0);
  const knockouts = [...(prior?.knockouts ?? []), evt.bustedNick || ''];
  const cashLabel = walletKind === 'play_money' ? Math.round(cash).toLocaleString(appLocale()) : formatMoney(cash);
  return { winnerId: evt.winnerId, cashLabel, bountyAdd: add, cash, knockouts };
}

type HudTournamentLike = { mode?: string; bounty?: number; bountyVariant?: string; progressiveBounty?: boolean };

/** The game label on the table HUD: GG calls a progressive knockout "PKO". */
export function hudModeLabel(t: HudTournamentLike): string {
  if (t.bountyVariant === 'ocean_ko') return 'OCEAN KO';
  if (t.progressiveBounty && t.mode === 'BOUNTY') return 'PKO';
  return String(t.mode || 'NLH').replace(/_/g, ' ');
}

/**
 * The bounty row on the table HUD. In a progressive knockout the hero watches their own bounty
 * grow; otherwise (or before they are seated) it is the fixed starting bounty. Null without one.
 */
export function hudBounty(t: HudTournamentLike, heroBounty: number | undefined): { label: string; value: number } | null {
  const mine = Number(heroBounty);
  if (t.progressiveBounty && Number.isFinite(mine) && mine > 0) return { label: 'My bounty', value: mine };
  const start = Number(t.bounty) || 0;
  return start > 0 ? { label: 'Bounty', value: start } : null;
}
