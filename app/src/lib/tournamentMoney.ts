import { money } from './api.ts';
import { appLocale } from './appLocale.ts';

/** Tournament amounts are Play Money, so they carry no currency sign. */
export function playMoney(cents: number | null | undefined, compact = false): string {
  return money(cents, compact).replace('$', '');
}

/** An amount of chips: whole ones at events and organizer tables, Play Money in hundredths elsewhere. */
export const chipText = (amount: number | null | undefined, isWhole: boolean) => (isWhole ? (Number(amount) || 0).toLocaleString(appLocale()) : playMoney(amount));

/** A Play Money result: "+500", "-500" or "0". */
export function signedMoney(cents: number): string {
  return `${cents > 0 ? '+' : cents < 0 ? '-' : ''}${playMoney(Math.abs(cents))}`;
}

/** Tournament names as shown: no dollar sign ("$5K" -> "5K") "Battle Royale" is just "Battle" and "Quick Flip" is "Speed Flip". */
export function playName(name: unknown): string {
  return String(name ?? '').replace(/\$/g, '').replace(/Battle Royale/g, 'Battle').replace(/Quick Flip/g, 'Speed Flip');
}

export const usesWholePlayChips=(t:any)=>!!t && !t.chip_economy && (['play_short_deck_pko','play_flip_go','play_target_satellite','play_mystery_battle','play_holdem_pko'].includes(t.ruleset) || (t.payout_curve === 'gg' && !!t.play_money));
export function tournamentMoney(t: any, amount: number | null | undefined, compact = false): string {
  if (usesWholePlayChips(t)) return `${(Number(amount) || 0).toLocaleString(appLocale())}`;
  return playMoney(amount, compact);
}

/** Paid Flip/PKO event prices and awards are whole PLAY; legacy event amounts are cents. */
export function eventPlayMoney(t: any, amount: number | null | undefined, compact = false): string {
  const value = Number(amount) || 0;
  if (!usesWholePlayChips(t)) return playMoney(value, compact);
  return compact ? playMoney(value * 100, true) : value.toLocaleString(appLocale());
}

type TableUnitState = { walletKind?: string; tournament?: { wholeChips?: boolean } | null };

/**
 * How a live table's prizes, bounties and prices are written: 'play_money' means whole chips
 * ("4,000 chips"), anything else goes through the hundredths formatter. The server says which unit
 * the event uses; without that flag the wallet kind decides, as before.
 */
export function tableAmountKind(state: TableUnitState | null | undefined): string | undefined {
  const whole = state?.tournament?.wholeChips;
  if (whole == null) return state?.walletKind;
  return whole ? 'play_money' : 'play_cents';
}

type AwardUnit = { playChips?: boolean; chipEconomy?: boolean };

/** Whether an award is in whole chips: the table's flag, or the award's own mark from an older server. */
export const wholeChipEvent = (state: TableUnitState | null | undefined, evt: AwardUnit): boolean =>
  state?.tournament?.wholeChips ?? Boolean(evt.chipEconomy || evt.playChips);

/** What a finisher won, with the unit named when it is whole chips. */
export function finishMoneyText(state: TableUnitState | null | undefined, evt: AwardUnit, amount: number): string {
  if (!wholeChipEvent(state, evt)) return playMoney(amount);
  return `${Number(amount).toLocaleString(appLocale())} ${state?.walletKind === 'organizer_chips' || evt.chipEconomy ? 'Cash Chips' : 'Play Money'}`;
}

/** An entry cost as the registration toast says it: whole-chip Play Money events name their unit. */
export function registrationAmountText(t: any, amount: number | null | undefined): string {
  const text = tournamentMoney(t, amount);
  return usesWholePlayChips(t) ? `${text} Play Money chips` : text;
}
