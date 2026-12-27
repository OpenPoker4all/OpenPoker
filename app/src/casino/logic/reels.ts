// Reel motion for the slots. The server sends the finished grid; this plans how the reels reach it.

export const REELS = 5;
export const ROWS = 3;
const MIN_MATCH = 3;
const WILD = 'wild';
/** Symbols worth waiting for: the last reels slow down only for a line of these that already pays. */
const PREMIUM: ReadonlySet<string> = new Set(['diamond', 'clover', 'seven', 'wild']);

export type SlotLine = Readonly<{ line: number; symbols: readonly string[]; count: number; amount: number }>;
export type ReelPlan = Readonly<{ stopAt: number; suspense: boolean }>;

const FIRST_STOP = 620;
const STOP_GAP = 210;
const SUSPENSE_GAP = 1250;
const QUICK_FIRST = 220;
const QUICK_GAP = 60;

/** True when the first `reels` columns already hold a paying premium line that the next reel can make longer. */
export function lineStillGrowing(grid: readonly (readonly string[])[], paylines: readonly (readonly number[])[], reels: number): boolean {
  if (reels < MIN_MATCH || reels >= REELS) return false;
  return paylines.some((rows) => {
    const shown = rows.slice(0, reels).map((row, reel) => grid[reel][row]);
    const symbol = shown.find((s) => s !== WILD) ?? WILD;
    return PREMIUM.has(symbol) && shown.every((s) => s === symbol || s === WILD);
  });
}

/** When each reel stops, in ms after the result arrives. Suspense is only ever for a line that already pays. */
export function planReels(grid: readonly (readonly string[])[], paylines: readonly (readonly number[])[], quick: boolean): readonly ReelPlan[] {
  return Array.from({ length: REELS }).reduce<ReelPlan[]>((plan, _, reel) => {
    const suspense = !quick && lineStillGrowing(grid, paylines, reel);
    const before = plan[reel - 1]?.stopAt ?? 0;
    const gap = suspense ? SUSPENSE_GAP : quick ? QUICK_GAP : STOP_GAP;
    const stopAt = reel === 0 ? (quick ? QUICK_FIRST : FIRST_STOP) : before + gap;
    return [...plan, { stopAt, suspense }];
  }, []);
}

/** The symbols a reel scrolls through, top to bottom: the result first, then filler, then what was showing. */
export function reelStrip(result: readonly string[], shown: readonly string[], symbols: readonly string[], filler: number, random: () => number = Math.random): readonly string[] {
  const between = Array.from({ length: filler }, () => symbols[Math.floor(random() * symbols.length)]);
  return [...result, ...between, ...shown];
}

/** Grid cells (reel, row) that belong to a winning line. */
export function winningCells(line: SlotLine, paylines: readonly (readonly number[])[]): readonly (readonly [number, number])[] {
  return paylines[line.line].slice(0, line.count).map((row, reel) => [reel, row] as const);
}

export const paidSymbol = (line: SlotLine): string => line.symbols.slice(0, line.count).find((s) => s !== WILD) ?? WILD;
