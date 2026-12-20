import type { Rect } from './showDrop';

/** Px kept between a bet or marker and the pot label or the board once it has stepped aside. */
const CENTRE_GAP = 6;
/** A marker this close to the pot label's middle counts as centred on it and steps to the right. */
const CENTRED_WITHIN = 2;

export type Step = { dx: number; dy: number };

const overlaps = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const moved = (r: Rect, dx: number, dy: number): Rect => ({ left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy });
const middle = (r: Rect) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });

/** The box around a set of rectangles, null for none. */
export function bounds(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  return {
    left: Math.min(...rects.map((r) => r.left)),
    top: Math.min(...rects.map((r) => r.top)),
    right: Math.max(...rects.map((r) => r.right)),
    bottom: Math.max(...rects.map((r) => r.bottom)),
  };
}

/**
 * The step that takes a bet, a blind marker or the dealer disc off the middle of the felt. It first backs
 * away from the community cards toward its own seat (up or down for a seat above or below the board,
 * sideways for a seat beside it), then steps to the side of the pot label. So a bet stays in front of the
 * player who made it, and the pot and the board are never covered.
 */
export function centreStep(marker: Rect, board: Rect | null, pot: Rect | null, centre: { x: number; y: number }, gap = CENTRE_GAP): Step {
  let dx = 0;
  let dy = 0;
  if (board && overlaps(marker, board)) {
    const at = middle(marker);
    const offX = (at.x - centre.x) / (board.right - board.left);
    const offY = (at.y - centre.y) / (board.bottom - board.top);
    if (Math.abs(offY) >= Math.abs(offX)) dy = offY <= 0 ? board.top - gap - marker.bottom : board.bottom + gap - marker.top;
    else dx = offX <= 0 ? board.left - gap - marker.right : board.right + gap - marker.left;
  }
  const clear = moved(marker, dx, dy);
  if (pot && overlaps(clear, pot)) dx += middle(clear).x < middle(pot).x - CENTRED_WITHIN ? pot.left - gap - clear.right : pot.right + gap - clear.left;
  return { dx: Math.round(dx), dy: Math.round(dy) };
}

const rectOf = (node: Element): Rect => {
  const r = node.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};
const drawn = (r: Rect) => r.right > r.left && r.bottom > r.top;

/**
 * Measure the wide table after layout and step every bet and blind marker off the board and the pot label,
 * and the dealer disc off the pot label (`--centre-dx` / `--centre-dy`; the disc keeps its own step off the
 * board, see placeDealerButton). The step already applied is taken off first, so running it again gives the
 * same answer. Holds for any seat count, window size or number of boards.
 */
export function placeMarkers(stage: HTMLElement): void {
  const board = bounds([...stage.querySelectorAll('.table-center .board .pcard, .table-center .multi-boards .pcard')].map(rectOf).filter(drawn));
  const label = stage.querySelector('.table-center .pot-label');
  const pot = label && drawn(rectOf(label)) ? rectOf(label) : null;
  const centre = middle(rectOf(stage));
  for (const node of stage.querySelectorAll<HTMLElement>('.table-bet, .blind-marker, .dealer-btn')) {
    const disc = node.classList.contains('dealer-btn');
    const appliedX = Number(node.dataset.centreDx) || 0;
    const appliedY = disc ? 0 : Number(node.dataset.centreDy) || 0;
    const step = centreStep(moved(rectOf(node), -appliedX, -appliedY), disc ? null : board, pot, centre);
    if (step.dx === appliedX && step.dy === appliedY) continue;
    node.dataset.centreDx = String(step.dx);
    node.style.setProperty('--centre-dx', `${step.dx}px`);
    if (disc) continue;
    node.dataset.centreDy = String(step.dy);
    node.style.setProperty('--centre-dy', `${step.dy}px`);
  }
}
