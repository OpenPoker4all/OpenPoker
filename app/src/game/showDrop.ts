/**
 * Where a card the player shows after the hand comes to rest: in the middle of the felt, on its own
 * spot, never on another seat's portrait.
 *
 * The seat is scaled by CSS on small screens, and a `translate` inside it moves the card by
 * offset x scale on screen, so the offset is worked out from the card's measured position and the
 * seat's measured scale instead of a fixed pixel factor.
 */
import type { Spot } from './tableStage';

export type Box = { left: number; top: number; width: number; height: number };
export type Point = { x: number; y: number };

/** The felt centre as % of the stage: the pot, the board and every chip move aim here. */
export const FELT_CENTRE: Spot = [50, 45];
/**
 * How far a card rests from the felt centre toward its own seat (0 = dead centre). A little pull
 * keeps the hands of two players who both show from landing exactly on top of each other.
 */
export const SHOW_DROP_PULL = 0.12;
/** Distance between the cards of one shown hand, in card widths, so each stays readable. */
export const SHOW_FAN_STEP = 0.7;

const finiteOr = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);

/** Screen px where card `index` of `count` shown by the seat at `seat` (stage %) comes to rest. */
export function showDropTarget(seat: Spot, stage: Box, cardWidth: number, index: number, count: number): Point {
  const at = (spot: Spot): Point => ({
    x: stage.left + (stage.width * spot[0]) / 100,
    y: stage.top + (stage.height * spot[1]) / 100,
  });
  const centre = at(FELT_CENTRE);
  const home = at(seat);
  const fan = (index - (Math.max(1, count) - 1) / 2) * finiteOr(cardWidth, 0) * SHOW_FAN_STEP;
  return {
    x: centre.x + (home.x - centre.x) * SHOW_DROP_PULL + fan,
    y: centre.y + (home.y - centre.y) * SHOW_DROP_PULL,
  };
}

export type ShowDropInput = {
  /** The seat's spot in the layout, in stage %. */
  seat: Spot;
  /** The stage on screen. */
  stage: Box;
  /** Screen px of the card's centre where it sits before it moves. */
  from: Point;
  cardWidth: number;
  index: number;
  count: number;
  /** The seat's scale on screen; a translate inside it is multiplied by this. */
  scale?: number;
};

/** The CSS `translate` (px, in the seat's own space) that carries the card to its resting spot. */
export function showDropOffset({ seat, stage, from, cardWidth, index, count, scale = 1 }: ShowDropInput): Point {
  const to = showDropTarget(seat, stage, cardWidth, index, count);
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { x: (to.x - from.x) / k, y: (to.y - from.y) / k };
}
