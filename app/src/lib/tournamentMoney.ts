import { money } from './api';

/** Tournament amounts are Play Money, so they carry no currency sign. */
export function playMoney(cents: number | null | undefined, compact = false): string {
  return money(cents, compact).replace('$', '');
}

/** Tournament names as shown: no dollar sign ("$5K" -> "5K") "Battle Royale" is just "Battle" and "Quick Flip" is "Speed Flip". */
export function playName(name: unknown): string {
  return String(name ?? '').replace(/\$/g, '').replace(/Battle Royale/g, 'Battle').replace(/Quick Flip/g, 'Speed Flip');
}

/** Paid Flip event prices and awards are whole PLAY; legacy event amounts are cents. */
export function eventPlayMoney(t: {ruleset?:string;chip_economy?:unknown}, amount: number, compact=false) {
  return (t.ruleset==='play_flip_go' || t.ruleset==='play_holdem_pko') && !t.chip_economy
    ? (compact ? playMoney(amount*100,true) : amount.toLocaleString('en-US'))
    : playMoney(amount,compact);
}
