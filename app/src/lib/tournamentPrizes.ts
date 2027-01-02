import { appLocale } from './appLocale.ts';
// Pure display helpers for tournament prizes. The payout table itself is
// computed on the server (OpenPlayers rule, server/tournament.js); the client only
// formats what the server sends, so the numbers can never drift.

export function prizeAmount(value: number, walletKind: string | undefined, formatMoney: (n: number) => string) {
  if (walletKind === 'organizer_chips') return value.toLocaleString(appLocale()) + ' Cash Chips';
  if (walletKind === 'play_money') return value.toLocaleString(appLocale()) + ' Play Money';
  return formatMoney(value);
}

export interface PayoutRow {
  place: number;
  amount: number;
  ticket?: string;
}

export interface FinishEvent {
  id?: string | number;
  nick: string;
  place: number;
  payout?: number;
  prize?: number;
  ticket?: string;
  /** Progressive knockout events: bounties this player won (the champion's own bounty included). */
  bountyWon?: number;
  /** Bubble-protection credit returned separately from tournament winnings. */
  bubbleRefund?: number;
}

/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
export function ordinal(n: number): string {
  const value = Math.floor(Number(n) || 0);
  const teen = value % 100;
  if (teen >= 11 && teen <= 13) return `${value}th`;
  const suffix: Record<number, string> = { 1: 'st', 2: 'nd', 3: 'rd' };
  return `${value}${suffix[value % 10] || 'th'}`;
}

/** A place in a results or prize table. "1st" is English only; every other language shows the number. */
export function placeLabel(n: number): string {
  return appLocale().startsWith('en') ? ordinal(n) : n.toLocaleString(appLocale());
}

function cleanPlayLabel(value: unknown): string {
  return String(value ?? '').replace(/\$/g, '').replace(/Battle Royale/g, 'Battle').replace(/Quick Flip/g, 'Speed Flip').trim();
}

/** User-facing satellite seat label: never exposes raw protocol tags (`target_stack:N`) or currency `$`. */
export function formatSatelliteTicket(ticket: unknown, targetName?: unknown): string {
  const raw = String(ticket ?? '').trim();
  const match = /^target_stack:(\d+)$/i.exec(raw);
  if (match) {
    const cleanTarget = cleanPlayLabel(targetName);
    if (cleanTarget) return /\bticket$/i.test(cleanTarget) ? cleanTarget : `${cleanTarget} ticket`;
    return `Target Stack (${Number(match[1]).toLocaleString(appLocale())}) ticket`;
  }
  const cleanTicket = cleanPlayLabel(raw);
  if (!cleanTicket) return 'Seat ticket';
  return /\bticket$/i.test(cleanTicket) ? cleanTicket : `${cleanTicket} ticket`;
}

/** The prize cell: the ticket for a satellite seat, otherwise the amount. */
export function prizeText(row: PayoutRow, formatMoney: (amount: number) => string): string {
  return row.ticket ? formatSatelliteTicket(row.ticket) : formatMoney(row.amount);
}

/** "3 places paid" / "1 place paid". */
export function placesPaidLabel(payouts: readonly PayoutRow[]): string {
  const count = payouts.length;
  return `${count} ${count === 1 ? 'place' : 'places'} paid`;
}

/**
 * The bubble line during play: "Bubble: 4th" while more players remain than
 * places paid, "In the money" once everyone left is paid, and nothing when the
 * field size is unknown or the event is decided.
 */
export function bubbleLabel(payouts: readonly PayoutRow[], playersLeft: number | null | undefined): string | null {
  if (!payouts.length || /^target_stack:\d+$/i.test(payouts[0].ticket ?? '') || playersLeft == null || playersLeft <= 1) return null;
  if (playersLeft <= payouts.length) return 'In the money';
  return `Bubble: ${ordinal(payouts.length + 1)}`;
}

/**
 * A satellite's prize line on the table: tickets still to win out of all tickets, e.g.
 * "2 / 2 Tickets". Once fewer players remain than seats, each of them holds a ticket, so the
 * count left is the players left. Null for an event that awards no tickets.
 */
export function satelliteTicketsLabel(payouts: readonly PayoutRow[], playersLeft: number | null | undefined, heroStack?: number): string | null {
  const match = /^target_stack:(\d+)$/i.exec(payouts[0]?.ticket ?? '');
  if (match) {
    const target = Number(match[1]).toLocaleString(appLocale());
    return heroStack == null ? `Target ${target}` : `${heroStack.toLocaleString(appLocale())} / ${target} chips`;
  }
  const total = payouts.filter((row) => !!row.ticket).length;
  if (!total) return null;
  const left = playersLeft == null ? total : Math.max(0, Math.min(total, playersLeft));
  return `${left} / ${total} ${total === 1 ? 'Ticket' : 'Tickets'}`;
}

/**
 * A freeroll with nothing guaranteed or collected has no prize pool, so it shows none instead of
 * "0.00". A paid event still shows 0 before its first entry; satellites pay seats, not a pool.
 */
export function freerollWithoutPool(
  t: { buyin?: unknown; fee?: unknown; mode?: unknown } | null | undefined,
  pool: unknown,
): boolean {
  if (!t || t.buyin == null || Number(t.buyin) > 0 || Number(t.fee) > 0) return false;
  return String(t.mode ?? '').toUpperCase() !== 'SATELLITE' && !(Number(pool) > 0);
}

/**
 * The pool an event's row, panel or lobby shows. A cancelled event has no prizes left to win, so it
 * shows none, whatever guarantee or entries its row still carries.
 */
export function advertisedPrizePool(t: { status?: unknown } | null | undefined, pool: unknown): number {
  return String(t?.status ?? '') === 'cancelled' ? 0 : Number(pool) || 0;
}

/** The guarantee a page may quote for an event. A cancelled event guarantees nothing, as it pays nothing. */
export function advertisedGuarantee(t: { status?: unknown; gtd?: unknown } | null | undefined): number {
  return advertisedPrizePool(t, t?.gtd);
}

type ListedEvent = {
  fee?: unknown; extra_prize_pool?: unknown; reload_pool?: unknown;
  status?: unknown; prizePool?: unknown; ruleset?: unknown; payout_curve?: unknown; mode?: unknown;
  bounty?: unknown; buyin?: unknown; gtd?: unknown; entrants?: unknown;
};

/** The pool of a tournament list row: the server's figure when it sends one, else the guarantee or the entries collected. */
export function listedPrizePool(t: ListedEvent): number {
  if (t.prizePool != null) return advertisedPrizePool(t, t.prizePool);
  const buyin = Number(t.buyin) || 0;
  const gg = t.payout_curve === 'gg' || t.ruleset === 'play_short_deck_pko';
  const knockout = t.mode === 'BOUNTY' || t.mode === 'MYSTERY' || t.ruleset === 'play_short_deck_pko';
  const bounty = Number(t.bounty) || 0;
  const deduction = bounty > 0 && (!gg || bounty < buyin) ? bounty : Math.floor(buyin / 2);
  const entry = knockout ? Math.max(0, buyin - deduction) : buyin + (gg ? 0 : Number(t.fee) || 0);
  const reloads = Number(gg ? t.extra_prize_pool : t.reload_pool) || 0;
  const funded = (Number(t.entrants) || 0) * entry + reloads;
  return advertisedPrizePool(t, Math.max(Number(t.gtd) || 0, funded));
}

// The Short Deck PKO splits each funded entry between placement and knockout prizes.
export function bountyFund(t: ListedEvent): number {
  if (t.status === 'cancelled' || t.ruleset !== 'play_short_deck_pko') return 0;
  const buyin = Number(t.buyin) || 0;
  return (Number(t.entrants) || 0) * Math.min(Number(t.bounty) || Math.floor(buyin / 2), buyin);
}

export const POOL_GROWS_TEXT = 'Grows as players register';
export const NO_POOL_TEXT = 'No prize pool';
export const BOUNTIES_ONLY_TEXT = 'Bounties only';


/**
 * A bounty event outside the GG engine whose bounty takes the whole buy-in: each entry adds
 * nothing to the regular pool (server/funded-bounties.js, bountyPart). The GG engine splits
 * such a buy-in in half instead, so its pool does grow.
 */
function entryPaysOnlyBounties(t: { buyin?: unknown; bounty?: unknown; mode?: unknown; payout_curve?: unknown }): boolean {
  const mode = String(t.mode ?? '').toUpperCase();
  if ((mode !== 'BOUNTY' && mode !== 'MYSTERY') || t.payout_curve === 'gg') return false;
  const buyin = Number(t.buyin) || 0;
  return buyin > 0 && Number(t.bounty) >= buyin;
}

/**
 * What a paid event shows instead of "0.00" while its pool is empty: that it has none once it
 * is cancelled or over, its guarantee, that entries pay only bounties, or that the pool grows
 * with each entry. The server pool is at least the guarantee, so the guarantee line only
 * appears when a caller holds the event row without a computed pool. Null when the pool has an
 * amount, for freerolls (see freerollWithoutPool) and for satellites, which pay seats.
 */
export function emptyPrizePoolText(
  t: { buyin?: unknown; fee?: unknown; gtd?: unknown; mode?: unknown; status?: unknown; bounty?: unknown; payout_curve?: unknown } | null | undefined,
  pool: unknown,
  formatMoney: (amount: number) => string,
): string | null {
  if (!t || Number(pool) > 0) return null;
  const status = String(t.status ?? '');
  // Nothing is left to win at a cancelled event, whether it charged an entry, paid seats or was free.
  if (status === 'cancelled') return NO_POOL_TEXT;
  if (!(Number(t.buyin) > 0 || Number(t.fee) > 0)) return null;
  if (String(t.mode ?? '').toUpperCase() === 'SATELLITE') return null;
  // A finished event takes no more entries: an empty pool there will not grow.
  if (status === 'completed') return NO_POOL_TEXT;
  const guarantee = Number(t.gtd) || 0;
  if (guarantee > 0) return `${formatMoney(guarantee)} guaranteed`;
  return entryPaysOnlyBounties(t) ? BOUNTIES_ONLY_TEXT : POOL_GROWS_TEXT;
}

/** The table's prize text: a satellite's tickets, Play Money chips, or money for other wallets. */
export function tablePrizeText(
  tournament: { heroStack?: number; payouts?: readonly PayoutRow[]; playersLeft?: number | null; prizePool?: number },
  walletKind: string | undefined,
  formatMoney: (amount: number) => string,
): string {
  const tickets = satelliteTicketsLabel(tournament.payouts || [], tournament.playersLeft, tournament.heroStack);
  if (tickets) return tickets;
  const pool = Number(tournament.prizePool) || 0;
  return prizeAmount(pool, walletKind, formatMoney);
}

/** The smallest prize still paid: its ticket or amount. Null while there is nothing to win. */
export function minCashText(payouts: readonly PayoutRow[], formatMoney: (amount: number) => string): string | null {
  const last = payouts[payouts.length - 1];
  if (last?.ticket) return formatSatelliteTicket(last.ticket);
  return Number(last?.amount) > 0 ? formatMoney(Number(last.amount)) : null;
}

export type BubbleStatus = { kind: 'away' | 'bubble' | 'itm'; toMoney: number };

/** Where the field stands against the money: players still to bust, on the bubble, or in the money. */
export function bubbleStatus(payouts: readonly PayoutRow[], playersLeft: number | null | undefined): BubbleStatus | null {
  if (!bubbleLabel(payouts, playersLeft) || playersLeft == null) return null;
  const toMoney = Math.max(0, playersLeft - payouts.length);
  if (toMoney === 0) return { kind: 'itm', toMoney };
  return { kind: toMoney === 1 ? 'bubble' : 'away', toMoney };
}

export type FinishBreakdown = { regular: string; bounty: string; total: string };

/**
 * A PKO finish split the way GG shows it: regular prize, bounty prize and their total. Null when
 * the player won no bounty or the prize is a seat ticket.
 */
export function finishBreakdown(evt: FinishEvent, formatMoney: (amount: number) => string): FinishBreakdown | null {
  const bounty = Math.max(0, Number(evt.bountyWon) || 0);
  if (!bounty || evt.ticket) return null;
  const regular = Math.max(0, Number(evt.payout ?? evt.prize ?? 0) || 0);
  return { regular: formatMoney(regular), bounty: formatMoney(bounty), total: formatMoney(regular + bounty) };
}

export function finishRefundText(evt: FinishEvent, formatMoney: (amount: number) => string): string | null {
  const amount = Math.max(0, Number(evt.bubbleRefund) || 0);
  return amount > 0 ? formatMoney(amount) : null;
}

/** What a finisher won, as the headline says it: the ticket, the bounties alone out of the money, or the prize. */
export function finishPrizeText(evt: FinishEvent, formatMoney: (amount: number) => string): string {
  if (evt.ticket) return formatSatelliteTicket(evt.ticket);
  const amount = Number(evt.payout ?? evt.prize ?? 0);
  const split = finishBreakdown(evt, formatMoney);
  return split && !(amount > 0) ? `${split.bounty} in bounties` : formatMoney(amount);
}

/** False for the winner of a free event: they won it, but no amount goes with the win. */
export const finishPaid = (evt: FinishEvent): boolean =>
  Boolean(evt.ticket) || Number(evt.payout ?? evt.prize ?? 0) > 0 || Number(evt.bountyWon) > 0;

/** The finish toast for a paid place, or for a PKO bust that won bounties out of the money. */
export function finishToast(evt: FinishEvent, formatMoney: (amount: number) => string): { title: string; body: string } {
  const split = finishBreakdown(evt, formatMoney);
  const paid = Number(evt.payout ?? evt.prize ?? 0) > 0;
  const extra = split && paid ? ` + ${split.bounty} in bounties` : '';
  return { title: `Finished ${ordinal(evt.place)}`, body: `${evt.nick} wins ${finishPrizeText(evt, formatMoney)}${extra}` };
}

/** The winner presentation title: the win, or the real paid place. */
export function finishTitle(place: number | undefined): string {
  return !place || place === 1 ? 'TOURNAMENT WINNER' : `FINISHED ${ordinal(place).toUpperCase()}`;
}
