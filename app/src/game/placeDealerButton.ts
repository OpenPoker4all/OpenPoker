import type { Rect } from './showDrop';

/** Px kept between the dealer disc and the nearest board card once it has stepped aside. */
const DEALER_BOARD_GAP = 4;

const overlaps = (a: Rect, b: Rect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Vertical px that moves the dealer disc off the board cards, 0 when it already covers none. On a narrow
 * phone the board runs almost the width of the felt, so a side seat's disc can only clear it above or below:
 * it takes the shorter way out (by the disc's centre against the cards it covers).
 */
export function dealerBoardShift(disc: Rect, cards: Rect[], gap = DEALER_BOARD_GAP): number {
  const hit = cards.filter((card) => overlaps(disc, card));
  if (!hit.length) return 0;
  const top = Math.min(...cards.map((c) => c.top));
  const bottom = Math.max(...cards.map((c) => c.bottom));
  const up = top - gap - disc.bottom;
  const down = bottom + gap - disc.top;
  return Math.abs(up) <= Math.abs(down) ? up : down;
}

/**
 * The step that keeps the dealer disc off the community cards, in px (0 when it covers none). Measured after
 * layout (like placeShownCards), so it holds for any seat count, screen or board count. The steps already
 * applied (its CSS translate: this one, and on a desktop table the sideways step off the pot label) are
 * taken off first, so running it again gives the same answer.
 */
export function measureDealerShift(stage: HTMLElement): number {
  const disc = stage.querySelector<HTMLElement>('.dealer-btn');
  if (!disc) return 0;
  const [aside, applied] = getComputedStyle(disc).translate.split(' ').map((px) => parseFloat(px) || 0);
  const r = disc.getBoundingClientRect();
  const home = { left: r.left - (aside || 0), right: r.right - (aside || 0), top: r.top - (applied || 0), bottom: r.bottom - (applied || 0) };
  const cards = [...stage.querySelectorAll<HTMLElement>('.table-center .board .pcard, .table-center .multi-boards .pcard')]
    .map((n) => n.getBoundingClientRect())
    .filter((c) => c.width > 0 && c.height > 0);
  return Math.round(dealerBoardShift(home, cards));
}

/**
 * Measure and apply the step right away (`--dealer-dy` on the disc), so what is laid out next, such as shown
 * cards, sees the disc where it ends up. Returns the step for the page to keep across re-renders.
 */
export function placeDealerButton(stage: HTMLElement): number {
  const shift = measureDealerShift(stage);
  stage.querySelector<HTMLElement>('.dealer-btn')?.style.setProperty('--dealer-dy', `${shift}px`);
  return shift;
}
