import { appLocale } from './appLocale.ts';
/** Tournament rebuy and add-on prompts: the lines they show and when they are offered. */

/** The currency the tournament's reload routes charge, sent by the server with the event. */
export type ReloadCurrency = 'PLAY' | 'USD';
type FormatMoney = (cents: number) => string;

const chipCount = (n: number) => n.toLocaleString(appLocale());
const two = (n: number) => String(n).padStart(2, '0');

/** Big blinds a stack makes: whole numbers stay whole, others keep one decimal. */
function bigBlinds(chips: number, bb: number) {
  if (!(bb > 0)) return '';
  const value = Math.round((chips / bb) * 10) / 10;
  return ` (${value} BB)`;
}

/**
 * A reload price in the currency it is charged in: Play Money in whole chips, USD from cents.
 * Null for an unknown currency, so no price is ever shown in a currency nobody charges.
 */
export function formatReloadPrice(amount: number, currency: string | null | undefined, formatMoney: FormatMoney, withUnit = true) {
  if (currency === 'PLAY') return withUnit ? `${chipCount(amount)} chips` : chipCount(amount);
  if (currency === 'USD') return formatMoney(amount);
  return null;
}

export type RebuyPromptInput = { chips: number; bb: number; cost: number; rebuysUsed: number; rebuyMax: number };

/**
 * The rebuy prompt's lines after a bust: the restart stack, the fee and the rebuys left. Null once
 * the rebuys are used up (rebuyMax -1 means unlimited) or when the currency is unknown.
 */
export function rebuyPromptText(input: RebuyPromptInput, currency: string | null | undefined, formatMoney: FormatMoney) {
  const unlimited = input.rebuyMax === -1;
  const remaining = unlimited ? Infinity : input.rebuyMax - input.rebuysUsed;
  const fee = formatReloadPrice(input.cost, currency, formatMoney);
  if (!(remaining > 0) || fee == null) return null;
  return {
    startLine: `Rebuy now and start again with ${chipCount(input.chips)} chips${bigBlinds(input.chips, input.bb)}.`,
    fee,
    chips: chipCount(input.chips),
    left: unlimited ? 'Unlimited' : `${remaining} of ${input.rebuyMax}`,
  };
}

export type RebuyOfferState = { offerUntil: number; stack: number; declinedUntil: number | null; now: number; rebuyOpen: boolean };

/**
 * The open rebuy offer's deadline while the player is busted, has not answered it and the rebuy
 * period is still open (the server refuses a sale once it closed); else 0.
 */
export function activeRebuyOffer(s: RebuyOfferState) {
  return s.rebuyOpen && s.offerUntil > s.now && s.stack <= 0 && s.offerUntil !== s.declinedUntil ? s.offerUntil : 0;
}

export type AddonPillState = { addonOpen: boolean; addonTaken: boolean; chips: number; stack: number; breakUntil: number | null; now: number };

/** The corner add-on pill: the same window the server sells in, whether or not the prompt was declined. */
export function addonPillOpen(s: AddonPillState) {
  return s.addonOpen && !s.addonTaken && s.chips > 0 && s.stack > 0 && s.breakUntil != null && s.breakUntil > s.now;
}

export type AddonPromptInput = { chips: number; bb: number; cost: number; fee: number; breakLeftMs: number };

/** The add-on prompt's lines at the break; null when the currency is unknown. */
export function addonPromptText(input: AddonPromptInput, currency: string | null | undefined, formatMoney: FormatMoney) {
  const fee = formatReloadPrice(input.cost + input.fee, currency, formatMoney);
  if (fee == null) return null;
  const secs = Math.max(0, Math.ceil(input.breakLeftMs / 1000));
  return {
    addLine: `Add ${chipCount(input.chips)} chips${bigBlinds(input.chips, input.bb)} to your stack before play resumes.`,
    fee,
    chips: chipCount(input.chips),
    timeLeft: `${Math.floor(secs / 60)}:${two(secs % 60)}`,
  };
}

export type AddonOfferState = { addonOpen: boolean; addonTaken: boolean; stack: number; breakUntil: number | null; now: number; answered: boolean };

/** Once per break while the break runs, to a player with chips who has not taken the add-on. */
export function shouldOfferAddon(s: AddonOfferState) {
  return s.addonOpen && !s.addonTaken && s.stack > 0 && s.breakUntil != null && s.breakUntil > s.now && !s.answered;
}

/** Where a player's answer to one break's add-on is kept, so a refresh or table move keeps it. */
export function addonAnswerKey(userId: number | string, tournamentId: string, breakUntil: number) {
  return `ggpoker.addonAnswered:${userId}:${tournamentId}:${breakUntil}`;
}

/** The corner pill: the chips added, then the fee, so neither reads as the other. */
export function addonPillLabel(chips: number, price: number, currency: string | null | undefined, formatMoney: FormatMoney) {
  const fee = formatReloadPrice(price, currency, formatMoney, false);
  return fee == null ? null : `Add-on ${chipCount(chips)} chips · Fee ${fee}`;
}

export type RebuyPeriodChange = { wasOpen: boolean | undefined; isOpen: boolean | undefined; finished: boolean };

/** The table notice GG shows once when an open rebuy period closes; null otherwise. */
export function rebuyClosedNotice(change: RebuyPeriodChange) {
  if (change.wasOpen !== true || change.isOpen !== false || change.finished) return null;
  return { title: 'Rebuy period is over', body: 'Rebuys are closed for the rest of the tournament.' };
}

/** Where the last rebuy-period state a player saw is kept, so a table move cannot lose the notice. */
export function rebuyPeriodKey(userId: number | string, tournamentId: string) {
  return `ggpoker.rebuyOpen:${userId}:${tournamentId}`;
}
