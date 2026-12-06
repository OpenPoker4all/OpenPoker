import { showDropOffset } from './showDrop';
import type { Spot } from './tableStage';

const SHOWN_SLOT = '.card-slot.fade-up';

const px = (value: string | undefined): number => {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) ? n : 0;
};

/** The translate the slot has right now (its drop animation included), in the seat's own px. */
function appliedTranslate(slot: HTMLElement): { x: number; y: number } {
  const [x, y] = getComputedStyle(slot).translate.split(' ');
  return { x: px(x), y: px(y) };
}

/**
 * Point every shown card at the middle of the felt. Each card is measured where it sits, then
 * `--show-x`/`--show-y` carry it to its resting spot (the CSS in table-show-card.css animates the move).
 * The seat is scaled on small screens, so the offset is divided by that scale.
 *
 * Safe to run again after a resize or a state change: the translate already applied is taken off
 * before the card's home position is read.
 */
export function placeShownCards(stage: HTMLElement, seatSpot: (seat: number) => Spot): void {
  const box = stage.getBoundingClientRect();
  // Read every position before writing any variable so a write cannot shift a later read.
  const placements = [...stage.querySelectorAll<HTMLElement>(SHOWN_SLOT)].flatMap((slot) => {
    const seatEl = slot.closest<HTMLElement>('.seat');
    const seat = Number(seatEl?.dataset.seat);
    if (!seatEl || !Number.isInteger(seat)) return [];
    const scale = seatEl.offsetWidth ? seatEl.getBoundingClientRect().width / seatEl.offsetWidth : 1;
    const rect = slot.getBoundingClientRect();
    const applied = appliedTranslate(slot);
    const hand = [...(slot.parentElement?.querySelectorAll(`:scope > ${SHOWN_SLOT}`) ?? [])];
    const offset = showDropOffset({
      seat: seatSpot(seat),
      stage: box,
      from: { x: rect.left + rect.width / 2 - applied.x * scale, y: rect.top + rect.height / 2 - applied.y * scale },
      cardWidth: slot.offsetWidth * scale,
      index: Math.max(0, hand.indexOf(slot)),
      count: Math.max(1, hand.length),
      scale,
    });
    return [{ slot, offset }];
  });
  for (const { slot, offset } of placements) {
    slot.style.setProperty('--show-x', `${offset.x}px`);
    slot.style.setProperty('--show-y', `${offset.y}px`);
  }
}
