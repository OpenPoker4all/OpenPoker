// Table stage: the rail box every table piece is laid out in. The skins share one rail,
// measured in their 1024px source: x 94-929, y 132-585. Seats sit on the rail in stage %.

export const SKIN_RAIL = { left: 94, top: 132, width: 836, height: 454, size: 1024 } as const;
export const RAIL_RATIO = SKIN_RAIL.width / SKIN_RAIL.height;
// Cushion bounds in the supplied 1448 × 1086 Emerald Royale artwork.
export const EMERALD_RAIL_RATIO = 1372 / 614;

export type StageMode = 'wide' | 'portrait';
export type StageBox = { left: number; top: number; width: number; height: number };
export type Spot = readonly [number, number];

const PORTRAIT_MAX_WIDTH = 760;
const SHORT_SCREEN = 520;
const MAX_STAGE_WIDTH = 1400;
const MIN_STAGE_SIDE = 60;
/** Portrait: px the rail may run past each screen edge (none: the oval art has its own rail), gap under the top bar, share of the bottom
 *  button row the rail runs behind, and the height range (x width) the upright skin may stretch to. */
const PORTRAIT_BLEED = 0;
// A fixed notice strip keeps connection/action messages above every seat.
const PORTRAIT_TOP_GAP = 46;
const PORTRAIT_UNDER_BAR = 0.5;
const PORTRAIT_MIN_RATIO = 1.3;
const PORTRAIT_MAX_RATIO = 2.1;
/** Phones: the bottom button row's fixed height (table-phone-layout.css --phone-bar-h). The rail is
 *  sized from this, not the live panel, so the table never jumps when your turn adds a row. */
export const PORTRAIT_ACTION_BAR = 84;

/** Room the seats need around the rail: seats are centred on it and hang over its edge. */
const PADS = {
  wide: { x: (w: number) => Math.max(80, Math.min(150, w * 0.07)), top: 96, bottom: 100 },
  short: { x: () => 90, top: 34, bottom: 16 },
} as const;

/** Seat art is drawn for a rail this wide. Desktop seats, cards and pot follow the rail from there. */
const SEAT_REFERENCE_WIDTH = 760;
const SEAT_MAX_SCALE = 1.6;
/** A short desktop window (several tables tiled on one screen) may shrink its seats this far. */
const SEAT_MIN_SCALE = 0.6;
/** A desktop seat reaches this far above and below its spot on the rail, at scale 1, plus a gap. */
const SEAT_HALF_HEIGHT = 56;
const SEAT_GAP = 6;
/** Screens up to these widths draw seats at a fixed step (the pre-existing compact desktop sizes). */
const COMPACT_STEPS = [[500, 0.65], [900, 0.85]] as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const hundredths = (value: number) => Math.round(value * 100) / 100;

/**
 * How large the seats (avatar, plate, hole cards) are drawn on a wide rail, as a multiple of their
 * drawn size. A large desktop window grows them with the rail, so a 1920 px window no longer shows
 * the same 48 px cards as a 900 px one; a short desktop window shrinks them so they clear the board.
 */
export function wideScale(stageWidth: number, screen: { width: number; height: number }, desktop = false): number {
  const step = COMPACT_STEPS.find(([maxWidth]) => screen.width <= maxWidth)?.[1] ?? 1;
  if (!desktop) return step;
  const proportional = stageWidth / SEAT_REFERENCE_WIDTH;
  if (screen.height < SHORT_SCREEN) return hundredths(clamp(proportional, SEAT_MIN_SCALE, step));
  return step < 1 ? step : hundredths(clamp(proportional, 1, SEAT_MAX_SCALE));
}

/** The board and pot grow at half the seats' rate: five cards must still fit between the side seats. */
export function centerScale(seatScale: number, screenWidth: number): number {
  if (seatScale > 1) return hundredths(1 + (seatScale - 1) / 2);
  return screenWidth <= COMPACT_STEPS[0][0] ? COMPACT_STEPS[0][1] : 1;
}

/** The top edge of the hero's cards above the hero's spot, at scale 1, with the taller all-in plate. */
const HERO_HAND_REACH = 92;
/** Each stacked run needs this much beside its cards: the row's padding and the gap to the next row. */
const RUN_ROW_EXTRA = 12;
const RUN_CARD_HEIGHTS = { min: 24, max: 84 } as const;

/**
 * Card height for a hand run two or three times, so the stacked boards fit between the top seat's
 * plate and the hero's cards instead of running over both. In px before the centre's own scale.
 */
export function runCardHeight(stageHeight: number, runs: number, seatScale: number, centreScale: number): number {
  const band = stageHeight - seatScale * (SEAT_HALF_HEIGHT + HERO_HAND_REACH) - 2 * SEAT_GAP;
  const perRun = (band / centreScale - runs * RUN_ROW_EXTRA) / Math.max(1, runs);
  return Math.floor(clamp(perRun, RUN_CARD_HEIGHTS.min, RUN_CARD_HEIGHTS.max));
}

export function stageMode(width: number, height: number, desktop = false): StageMode {
  return !desktop && width <= PORTRAIT_MAX_WIDTH && height > width ? 'portrait' : 'wide';
}

/** The largest rail box that fits between the top bar and the action bar with room for seats. */
export function stageBox(opts: { width: number; height: number; topBar: number; actionBar: number; wideRatio?: number; desktop?: boolean }): StageBox {
  const mode = stageMode(opts.width, opts.height, opts.desktop);
  return mode === 'portrait' ? portraitBox(opts) : wideBox(opts);
}

type WideOpts = { width: number; height: number; topBar: number; actionBar: number; wideRatio?: number; desktop?: boolean };

/** Wide screens: the largest rail box between the bars, with room for seats around it. */
function wideBox(opts: WideOpts): StageBox {
  if (!opts.desktop) return railBox(opts, 1);
  // Larger seats need more room above and below the rail, which narrows the rail and so the seats:
  // settle the two together. Each round moves the scale less than the one before.
  let box = railBox(opts, 1);
  for (let round = 0; round < 4; round++) box = railBox(opts, wideScale(box.width, opts, true));
  return box;
}

/** Room above and below the rail for seats drawn at `scale`. */
function seatPads(opts: WideOpts, scale: number): { top: number; bottom: number } {
  const emerald = opts.wideRatio === EMERALD_RAIL_RATIO;
  if (opts.height >= SHORT_SCREEN) {
    const drawn = emerald ? { top: 70, bottom: 65 } : PADS.wide;
    return { top: drawn.top * Math.max(1, scale), bottom: drawn.bottom * Math.max(1, scale) };
  }
  if (!opts.desktop) return PADS.short;
  // Desktop seats keep their avatar and plate in a short window, so they need their real height.
  const reach = SEAT_HALF_HEIGHT * scale + SEAT_GAP;
  return { top: reach, bottom: reach };
}

function railBox(opts: WideOpts, scale: number): StageBox {
  const { width, height, topBar, actionBar, wideRatio = RAIL_RATIO } = opts;
  const pads = { x: (height < SHORT_SCREEN ? PADS.short : PADS.wide).x, ...seatPads(opts, scale) };
  const padX = wideRatio === EMERALD_RAIL_RATIO ? Math.max(60, Math.min(pads.x(width), width * 0.12)) : pads.x(width);
  const availW = Math.max(MIN_STAGE_SIDE, width - 2 * padX);
  const availH = Math.max(MIN_STAGE_SIDE, height - topBar - actionBar - pads.top - pads.bottom);
  // Compact desktop windows need deeper felt for stacked runouts between the seats.
  const ratio = wideRatio === EMERALD_RAIL_RATIO && height >= SHORT_SCREEN
    ? Math.min(wideRatio, Math.max(.8, width / 360 - .2)) : wideRatio;
  const w = Math.min(availW, availH * ratio, MAX_STAGE_WIDTH);
  const h = w / ratio;
  return { left: Math.round((width - w) / 2), top: Math.round(topBar + pads.top + (availH - h) / 2), width: Math.round(w), height: Math.round(h) };
}

/**
 * Phones held upright (portrait layout): the oval always fills the screen edge to edge and runs from
 * just under the top bar into the bottom button row. Its height follows the screen, so the skin
 * stretches (TablePage passes the size to CSS) instead of the table shrinking on short screens.
 */
function portraitBox({ width, height, topBar }: { width: number; height: number; topBar: number; actionBar: number }): StageBox {
  const w = Math.max(MIN_STAGE_SIDE, width + 2 * PORTRAIT_BLEED);
  const top = topBar + PORTRAIT_TOP_GAP;
  const reach = height - top - PORTRAIT_ACTION_BAR * (1 - PORTRAIT_UNDER_BAR);
  const h = Math.max(MIN_STAGE_SIDE, Math.min(w * PORTRAIT_MAX_RATIO, Math.max(w * PORTRAIT_MIN_RATIO, reach)));
  return { left: Math.round((width - w) / 2), top: Math.round(top), width: Math.round(w), height: Math.round(h) };
}

// Spots per seat count, hero first, then clockwise. x/y are % of the stage (the rail box).
// Paired top seats sit slightly above the rail to clear diagonal players’ cards.
const WIDE: Record<number, Spot[]> = {
  2: [[50, 100], [50, 0]],
  3: [[50, 100], [11, 22], [89, 22]],
  4: [[50, 100], [0, 50], [50, 0], [100, 50]],
  5: [[50, 100], [3, 76], [21, 8], [79, 8], [97, 76]],
  6: [[50, 100], [3, 76], [11, 22], [50, 0], [89, 22], [97, 76]],
  7: [[50, 100], [1, 66], [8, 26], [31, -3], [69, -3], [92, 26], [99, 66]],
  8: [[50, 100], [19, 97], [1, 64], [8, 26], [50, 0], [92, 26], [99, 64], [81, 97]],
  9: [[50, 100], [19, 97], [1, 64], [8, 26], [31, -3], [69, -3], [92, 26], [99, 64], [81, 97]],
};

// Portrait seats follow the portrait layout: the hero in the bottom-left corner, the others up the side
// rails and across the top (clockwise from the hero), and the bottom-right corner left free for the
// stacked raise presets.
const PORTRAIT: Record<number, Spot[]> = {
  2: [[20, 84], [50, 8]],
  3: [[20, 84], [17, 26], [83, 26]],
  4: [[20, 84], [16, 46], [50, 8], [84, 46]],
  5: [[20, 84], [16, 56], [24, 13], [76, 13], [84, 56]],
  6: [[20, 84], [16, 62], [16, 30], [50, 8], [84, 30], [84, 62]],
  7: [[20, 84], [16, 64], [16, 38], [30, 11], [70, 11], [84, 38], [84, 64]],
  8: [[20, 84], [16, 66], [16, 43], [20, 19], [50, 8], [80, 19], [84, 43], [84, 66]],
  9: [[20, 84], [16, 68], [16, 49], [16, 30], [31, 10], [69, 10], [84, 30], [84, 49], [84, 68]],
}

export function seatLayout(seats: number, mode: StageMode): Spot[] {
  const n = Math.max(2, Math.min(9, Math.round(seats) || 6));
  return (mode === 'portrait' ? PORTRAIT : WIDE)[n];
}

/**
 * A spot `dist` px from a seat toward the stage centre, shifted `side` px to the right of that
 * line (as seen from the seat). Returns stage %. Keeps bets and buttons clear of the seat art.
 */
export function inward(spot: Spot, box: { width: number; height: number }, dist: number, side = 0): [number, number] {
  const sx = (spot[0] / 100) * box.width;
  const sy = (spot[1] / 100) * box.height;
  const vx = box.width / 2 - sx;
  const vy = box.height / 2 - sy;
  const len = Math.hypot(vx, vy) || 1;
  const ux = vx / len;
  const uy = vy / len;
  const px = sx + ux * dist - uy * side;
  const py = sy + uy * dist + ux * side;
  const round = (v: number) => Math.round(v * 10) / 10;
  return [round((px / box.width) * 100), round((py / box.height) * 100)];
}

/** A point from `inward`, moved a further `dist` px toward the middle of the felt and `side` px to its right. */
export function further(at: [number, number], spot: Spot, box: { width: number; height: number }, dist: number, side = 0): [number, number] {
  if (!dist && !side) return at;
  const [x, y] = inward(spot, box, dist, side);
  const [x0, y0] = inward(spot, box, 0);
  const round = (v: number) => Math.round(v * 10) / 10;
  return [round(at[0] + x - x0), round(at[1] + y - y0)];
}

// Match the inner line in phone-table-3d.svg, in its 400 × 720 viewBox.
const PHONE_LINE = [
  [[200, 78], [262, 78], [292, 88], [296, 132]],
  [[296, 132], [308, 268], [320, 404], [332, 540]],
  [[332, 540], [336, 590], [292, 640], [200, 640]],
  [[200, 640], [108, 640], [64, 590], [68, 540]],
  [[68, 540], [80, 404], [92, 268], [104, 132]],
  [[104, 132], [108, 88], [138, 78], [200, 78]],
].flatMap((curve) => Array.from({ length: 65 }, (_, i): Spot => {
  const t = i / 64, u = 1 - t;
  const at = (axis: number) => u ** 3 * curve[0][axis] + 3 * u ** 2 * t * curve[1][axis]
    + 3 * u * t ** 2 * curve[2][axis] + t ** 3 * curve[3][axis];
  return [at(0) / 4, at(1) / 7.2];
}));

/** Anchor the blind to the painted line, independently of card size or seat content. */
export function phoneBlindSpot(seat: Spot, box: { width: number; height: number }): Spot {
  const distance = (p: Spot) => ((p[0] - seat[0]) * box.width) ** 2 + ((p[1] - seat[1]) * box.height) ** 2;
  return PHONE_LINE.reduce((best, point) => distance(point) < distance(best) ? point : best);
}
