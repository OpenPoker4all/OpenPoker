// Chips on a betting layout: placing, undo, double and rebet. Amounts are integer cents.

export type PlacedChip = Readonly<{ spot: string; amount: number }>;
export type Placed = readonly PlacedChip[];
export type SpotTotals = Readonly<Record<string, number>>;

export const NO_BETS: Placed = Object.freeze([]);

export const spotTotals = (placed: Placed): SpotTotals =>
  placed.reduce<Record<string, number>>((sum, c) => ({ ...sum, [c.spot]: (sum[c.spot] ?? 0) + c.amount }), {});

export const stakeOf = (placed: Placed): number => placed.reduce((sum, c) => sum + c.amount, 0);

/** Adds a chip unless it would take the stake above `limit` (the balance or the table maximum). */
export function placeChip(placed: Placed, spot: string, amount: number, limit: number): Placed {
  if (amount <= 0 || stakeOf(placed) + amount > limit) return placed;
  return [...placed, { spot, amount }];
}

/** For games with one bet per round: a new spot takes over the whole stake, the same spot adds to it. */
export function moveChip(placed: Placed, spot: string, amount: number, limit: number): Placed {
  if (!placed.length || placed[0].spot === spot) return placeChip(placed, spot, amount, limit);
  return placed.map((c) => ({ ...c, spot }));
}

export const undoChip = (placed: Placed): Placed => placed.slice(0, -1);

export function doubleBets(placed: Placed, limit: number): Placed {
  return stakeOf(placed) * 2 > limit ? placed : [...placed, ...placed];
}

/** Chip faces that make up an amount, largest first, for drawing a stack (at most `max` chips). */
export function chipStack(amount: number, faces: readonly number[], max = 5): readonly number[] {
  const sorted = [...faces].sort((a, b) => b - a);
  const all = sorted.reduce<{ left: number; chips: number[] }>(({ left, chips }, face) => {
    const n = Math.min(max, Math.floor(left / face));
    return { left: left - n * face, chips: [...chips, ...Array.from({ length: n }, () => face)] };
  }, { left: amount, chips: [] }).chips;
  return (all.length ? all : sorted.slice(-1)).slice(0, max);
}
