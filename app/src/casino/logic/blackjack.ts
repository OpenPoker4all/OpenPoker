// Blackjack hand reading for the page. The server deals and settles; this only describes the cards shown.

export type HandTotal = Readonly<{ total: number; soft: boolean; known: boolean }>;

const pointsOf = (card: string): number => {
  const rank = card[0];
  if (rank === 'A') return 11;
  return 'TJQK'.includes(rank) ? 10 : Number(rank);
};

export function handTotal(cards: readonly string[]): HandTotal {
  const seen = cards.filter((c) => c && c !== '??');
  const aces = seen.filter((c) => c[0] === 'A').length;
  const high = seen.reduce((sum, c) => sum + pointsOf(c), 0);
  const drop = Math.min(aces, Math.max(0, Math.ceil((high - 21) / 10)));
  return { total: high - drop * 10, soft: aces - drop > 0, known: seen.length === cards.length };
}

export const isNatural = (cards: readonly string[]): boolean => cards.length === 2 && handTotal(cards).total === 21;

/** "17", or "7 / 17" while an ace can still count as one. */
export function totalLabel(cards: readonly string[]): string {
  if (!cards.length) return '';
  const { total, soft } = handTotal(cards);
  return soft && total < 21 ? `${total - 10} / ${total}` : String(total);
}

/** Double is offered on the first two cards when the balance covers a second stake. */
export const canDouble = (cards: readonly string[], bet: number, balance: number): boolean => cards.length === 2 && balance >= bet;
