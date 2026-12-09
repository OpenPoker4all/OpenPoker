/**
 * Where cards the players show after the hand come to rest: on the felt in front of the player who showed
 * them, covering nothing. Every avatar, nameplate, board card, pot label and chip the page measured is an
 * obstacle; each hand takes the free spot nearest to its own seat, on the table side of it. When the table is
 * too crowded for full-size cards they are drawn smaller, then fanned, and only as a last resort allowed to
 * cover the least they must.
 *
 * The seat is scaled by CSS on small screens, and a `translate` inside it moves the card by offset x scale on
 * screen, so offsets are worked out from measured positions and the seat's measured scale, never from fixed
 * pixel factors.
 */
import type { Spot } from './tableStage';

/** The stage: where the table is drawn, in screen px. */
export type Box = { left: number; top: number; width: number; height: number };
/** Something on the felt a shown card must not cover, in screen px. */
export type Rect = { left: number; top: number; right: number; bottom: number };
export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type ShowMode = 'wide' | 'portrait';
/** One shown hand: where its player sits (the avatar's centre), how many cards are face up, and their size at
 *  rest when it differs from the default (the hero's cards are larger than the others'). */
export type HandRequest = { seat: Point; count: number; card?: Size };
/** `spots` holds the centre of every card per hand; `scale` and `step` say how the cards were drawn; `clear` is
 *  false when some card still covers something because the felt had no free room left. */
export type ShowLayout = { spots: Point[][]; scale: number; step: number; clear: boolean };

/** The pot and board are centred here, as % of the stage; hands rest on the player's side of it. */
export const FELT_CENTRE: Spot = [50, 45];
/** Card sizes tried in turn: full size first, then smaller until every shown hand finds room. */
export const SHOW_SCALES = [1, 0.8, 0.64] as const;
/** Distance between the cards of a hand, in card widths: just over 1 so every rank stays visible. */
const STEP_APART = 1.06;
/** The fan used only when even the smallest cards cannot sit side by side. */
const STEP_FAN = 0.7;
const VARIANTS: readonly { scale: number; step: number }[] = [
  ...SHOW_SCALES.map((scale) => ({ scale, step: STEP_APART })),
  { scale: SHOW_SCALES[SHOW_SCALES.length - 1], step: STEP_FAN },
];
/** Free space kept between a shown card and anything else, in px. */
const CLEARANCE = 4;
/** How much sideways drift from the line seat -> table middle counts against a spot, versus distance along it. */
const SIDEWAYS_COST = 1.5;
/** Overlap is far worse than distance when no spot is free: area is weighed this much more. */
const CROWDING_WEIGHT = 100;
const MAX_CANDIDATES = 12000;
/** The playing surface inside the rail, as half-axes (share of the stage) of a rounded oval centred on the stage. */
const FELT: Record<ShowMode, { x: number; y: number }> = { wide: { x: 0.43, y: 0.42 }, portrait: { x: 0.47, y: 0.41 } };
const FELT_ROUNDNESS = 3;

const positive = (value: number): number => (Number.isFinite(value) && value > 0 ? value : 0);
const around = (c: Point, width: number, height: number): Rect => ({ left: c.x - width / 2, right: c.x + width / 2, top: c.y - height / 2, bottom: c.y + height / 2 });
const touches = (a: Rect, b: Rect, gap: number): boolean => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;
const overlapArea = (a: Rect, b: Rect): number => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
};

type Felt = { cx: number; cy: number; ax: number; ay: number };
const insideFelt = (r: Rect, f: Felt): boolean => [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]]
  .every(([x, y]) => (Math.abs(x - f.cx) / f.ax) ** FELT_ROUNDNESS + (Math.abs(y - f.cy) / f.ay) ** FELT_ROUNDNESS <= 1);

/** Candidate centres for a hand, spread evenly over the stage. */
function gridOf(stage: Box, pitch: number): Point[] {
  const step = Math.max(2, pitch, Math.sqrt((positive(stage.width) * positive(stage.height)) / MAX_CANDIDATES));
  const points: Point[] = [];
  for (let y = stage.top; y <= stage.top + stage.height; y += step) {
    for (let x = stage.left; x <= stage.left + stage.width; x += step) points.push({ x, y });
  }
  return points;
}

type Context = { stage: Box; felt: Felt; middle: Point; obstacles: readonly Rect[]; grid: Point[]; seats: readonly Point[] };

/** True when `c` is nearer to `seat` than to any other seat: the hand reads as that player's. */
const belongsTo = (c: Point, seat: Point, seats: readonly Point[]): boolean => {
  const own = Math.hypot(c.x - seat.x, c.y - seat.y);
  return seats.every((other) => !Number.isFinite(other.x) || !Number.isFinite(other.y) || (other.x === seat.x && other.y === seat.y) || Math.hypot(c.x - other.x, c.y - other.y) >= own);
};

/**
 * Where the hand goes: the free spot nearest the player on the table side, else the least crowded one. With
 * `owned`, only spots nearer this player than any other player count, so the hand cannot read as someone else's.
 */
function placeHand(request: HandRequest, size: Size, ctx: Context, placed: readonly Rect[], owned: boolean): { at: Point; clear: boolean } {
  const seat = Number.isFinite(request.seat.x) && Number.isFinite(request.seat.y) ? request.seat : ctx.middle;
  const toMiddle = { x: ctx.middle.x - seat.x, y: ctx.middle.y - seat.y };
  const length = Math.hypot(toMiddle.x, toMiddle.y);
  const u = length > 0 ? { x: toMiddle.x / length, y: toMiddle.y / length } : { x: 0, y: 0 };
  const stageRect: Rect = { left: ctx.stage.left, top: ctx.stage.top, right: ctx.stage.left + ctx.stage.width, bottom: ctx.stage.top + ctx.stage.height };

  const scored = ctx.grid.flatMap((c) => {
    const r = around(c, size.width, size.height);
    if (r.left < stageRect.left || r.right > stageRect.right || r.top < stageRect.top || r.bottom > stageRect.bottom) return [];
    const dx = c.x - seat.x, dy = c.y - seat.y;
    const along = dx * u.x + dy * u.y;
    const sideways = Math.sqrt(Math.max(0, dx * dx + dy * dy - along * along));
    return [{ c, r, along, cost: Math.max(0, along) + SIDEWAYS_COST * sideways, onFelt: insideFelt(r, ctx.felt) }];
  });
  if (!scored.length) return { at: { x: ctx.middle.x, y: ctx.middle.y }, clear: false };

  const free = (r: Rect) => !ctx.obstacles.some((o) => touches(r, o, CLEARANCE)) && !placed.some((p) => touches(r, p, CLEARANCE));
  const inFront = scored
    .filter((s) => s.onFelt && s.along >= 0 && (!owned || belongsTo(s.c, seat, ctx.seats)))
    .sort((a, b) => a.cost - b.cost);
  const found = inFront.find((s) => free(s.r));
  if (found) return { at: found.c, clear: true };

  const crowding = (r: Rect) => ctx.obstacles.reduce((sum, o) => sum + 4 * overlapArea(r, o), 0) + placed.reduce((sum, p) => sum + overlapArea(r, p), 0);
  const best = (inFront.length ? inFront : scored).reduce((a, b) => (crowding(b.r) * CROWDING_WEIGHT + b.cost < crowding(a.r) * CROWDING_WEIGHT + a.cost ? b : a));
  return { at: best.c, clear: false };
}

/**
 * Resting spots for every shown hand at once. `hands` lists each shown hand in the order they are placed;
 * `obstacles` is everything on the felt a card must not cover; `seats` is where every player sits, so a hand is
 * kept nearer its own player than any other (the shown hands' own seats when omitted). Returns the centre of
 * every card, per hand, and how the cards were drawn (see ShowLayout).
 *
 * Preference order: full-size cards clear and nearest their own player, then smaller cards the same way, then
 * the same two without the "nearest their own player" rule, and last the least crowded spots that exist.
 */
export function showDropLayout(stage: Box, hands: readonly HandRequest[], card: Size, obstacles: readonly Rect[], mode: ShowMode = 'wide', seats: readonly Point[] = hands.map((hand) => hand.seat)): ShowLayout {
  const w = positive(card.width);
  const h = positive(card.height);
  const half = FELT[mode] ?? FELT.wide;
  const felt: Felt = { cx: stage.left + stage.width / 2, cy: stage.top + stage.height / 2, ax: Math.max(1, stage.width * half.x), ay: Math.max(1, stage.height * half.y) };
  const middle = { x: stage.left + (stage.width * FELT_CENTRE[0]) / 100, y: stage.top + (stage.height * FELT_CENTRE[1]) / 100 };
  const counts = hands.map((hand) => Math.floor(positive(hand.count)));
  const attempt = ({ scale, step }: { scale: number; step: number }, owned: boolean): ShowLayout => {
    const ctx: Context = { stage, felt, middle, obstacles, seats, grid: gridOf(stage, (w * scale) / 6) };
    const placed: Rect[] = [];
    const spots: Point[][] = [];
    let clear = true;
    hands.forEach((hand, i) => {
      const n = counts[i];
      if (!n) { spots.push([]); return; }
      const own = hand.card ? { width: positive(hand.card.width) || w, height: positive(hand.card.height) || h } : { width: w, height: h };
      const size = { width: own.width * scale, height: own.height * scale };
      const width = size.width * (1 + (n - 1) * step);
      const spot = placeHand(hand, { width, height: size.height }, ctx, placed, owned);
      clear = clear && spot.clear;
      placed.push(around(spot.at, width, size.height));
      spots.push(Array.from({ length: n }, (_, k) => ({ x: spot.at.x - width / 2 + size.width / 2 + k * size.width * step, y: spot.at.y })));
    });
    return { spots, scale, step, clear };
  };

  let last: ShowLayout = { spots: [], scale: 1, step: STEP_APART, clear: true };
  for (const owned of [true, false]) {
    for (const variant of VARIANTS) {
      last = attempt(variant, owned);
      if (last.clear) return last;
    }
  }
  return last;
}

/** The CSS `translate` (px, in the seat's own space) that carries a card from `from` to `to` on screen. */
export function showDropOffset(from: Point, to: Point, scale = 1): Point {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { x: (to.x - from.x) / k, y: (to.y - from.y) / k };
}
