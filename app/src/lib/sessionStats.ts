// The numbers of a player's session at a table. Pure, so Node can test it directly.

export type SessionOutcome = 'won' | 'lost' | 'tie' | 'free';
/** One finished hand from `/api/hands/session`. Amounts are in the table's own chips. */
export type SessionHand = {
  id: number; handNo: number; tableId: string; at: number; cards: string[]; board: string[];
  put: number; won: number; net: number; outcome: SessionOutcome;
};
export type SessionStats = {
  hands: number; won: number; lost: number; tied: number; free: number; profit: number;
  /** Profit as a percentage of the chips put into pots; null until any chips went in. */
  roi: number | null;
};

const count = (hands: readonly SessionHand[], outcome: SessionOutcome) => hands.filter((h) => h.outcome === outcome).length;

export function sessionStats(hands: readonly SessionHand[]): SessionStats {
  const put = hands.reduce((sum, h) => sum + h.put, 0);
  const profit = hands.reduce((sum, h) => sum + h.net, 0);
  return {
    hands: hands.length, won: count(hands, 'won'), lost: count(hands, 'lost'), tied: count(hands, 'tie'), free: count(hands, 'free'),
    profit, roi: put > 0 ? (profit / put) * 100 : null,
  };
}

/** Adds newly fetched hands, newest first, without repeats. A gap longer than `gapMs` starts a new session. */
export function mergeHands(known: readonly SessionHand[], fresh: readonly SessionHand[], gapMs: number | null): SessionHand[] {
  const added = fresh.filter((h) => !known.some((k) => k.id === h.id));
  if (gapMs !== null && known.length && added.length && added[added.length - 1].at - known[0].at > gapMs) return [...added];
  const ids = new Set(known.map((h) => h.id));
  return [...fresh.filter((h) => !ids.has(h.id)), ...known].sort((a, b) => b.id - a.id);
}

/** Leaves out the hand still on the table, so the window never tells its result before the cards do. */
export function finishedHands(hands: readonly SessionHand[], tableId: string, onTable: number | null): SessionHand[] {
  return hands.filter((h) => onTable === null || h.tableId !== tableId || h.handNo !== onTable);
}

export function signed(amount: number, format: (value: number) => string): string {
  if (amount === 0) return format(0);
  return `${amount > 0 ? '+' : '−'}${format(Math.abs(amount))}`;
}

export function roiLabel(roi: number | null): string {
  if (roi === null) return '–';
  const rounded = Math.round(roi * 10) / 10;
  return `${signed(rounded, String)}%`;
}

export type ChartLine = { points: string; zeroY: number };
/** The running profit, oldest hand first, starting from zero. */
export function profitLine(hands: readonly SessionHand[], width: number, height: number): ChartLine | null {
  if (hands.length < 2) return null;
  const totals = [...hands].reverse().reduce<number[]>((list, h) => [...list, list[list.length - 1] + h.net], [0]);
  const top = Math.max(...totals);
  const span = top - Math.min(...totals) || 1;
  const y = (value: number) => Math.round((1 + ((top - value) / span) * (height - 2)) * 10) / 10;
  const x = (index: number) => Math.round((index / (totals.length - 1)) * width * 10) / 10;
  return { points: totals.map((value, index) => `${x(index)},${y(value)}`).join(' '), zeroY: y(0) };
}
