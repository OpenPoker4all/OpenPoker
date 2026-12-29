import { eventPlayMoney, usesWholePlayChips } from './tournamentMoney.ts';
import { listedPrizePool } from './tournamentPrizes.ts';

/** Play Money hundredths, so whole-chip and hundredths events can be compared. */
const inCents = (t: any, amount: number) => amount * (usesWholePlayChips(t) ? 100 : 1);
const priceOf = (t: any) => (Number(t.buyin) || 0) + (Number(t.fee) || 0);

export type BattleGroup = { key: number; buyin: string; upTo: string | null; entrants: number; bots: number; events: any[] };

/** One tile per real entry price. `upTo` is null while no event at that price has a prize pool. */
export function battleGroups(events: readonly any[]): BattleGroup[] {
  const byPrice = new Map<number, any[]>();
  for (const t of events) {
    const key = inCents(t, priceOf(t));
    byPrice.set(key, [...(byPrice.get(key) ?? []), t]);
  }
  return [...byPrice.entries()].sort((a, b) => a[0] - b[0]).map(([key, list]) => {
    const best = battleTopEvents(list)[0];
    return {
      key, events: list, buyin: eventPlayMoney(list[0], priceOf(list[0])),
      upTo: listedPrizePool(best) > 0 ? eventPlayMoney(best, listedPrizePool(best), true) : null,
      entrants: list.reduce((n, t) => n + (Number(t.entrants) || 0), 0),
      bots: list.reduce((n, t) => n + (Number(t.bots) || 0), 0),
    };
  });
}

/** Events with the largest prize pool first. */
export const battleTopEvents = (events: readonly any[]) =>
  [...events].sort((a, b) => inCents(b, listedPrizePool(b)) - inCents(a, listedPrizePool(a)));
