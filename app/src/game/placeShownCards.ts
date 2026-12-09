import { showDropLayout, showDropOffset, type Point, type Rect } from './showDrop';

const SHOWN_SLOT = '.cards > .card-slot.fade-up';

/**
 * Everything on the felt a shown card must not cover: avatars and nameplates (with their badges), the cards
 * still in a seat, the board and the pot, the dealer and blind markers, and the chips in front of players.
 */
const OBSTACLES = [
  '.seat .avatar-wrap', '.seat .plate', '.seat .action-badge', '.seat .allin-equity', '.seat .board-outcomes',
  '.seat .cards > .card-slot:not(.fade-up)',
  '.table-center .pcard', '.table-center .pot-label', '.table-center .pot-chips', '.table-center .live-pot',
  '.table-center .hand-strength', '.table-center .rabbit-label', '.table-center .bad-beat-banner',
  '.dealer-btn', '.blind-marker', '.table-bet',
].join(',');

const px = (value: string | undefined): number => {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) ? n : 0;
};

/** The translate the slot has right now (its drop animation included), in the seat's own px. */
function appliedTranslate(slot: HTMLElement): { x: number; y: number } {
  const [x, y] = getComputedStyle(slot).translate.split(' ');
  return { x: px(x), y: px(y) };
}

/** The seat's scale on screen (CSS scales seats on small screens), 1 when it cannot be measured. */
function seatScale(seat: HTMLElement): number {
  return seat.offsetWidth ? seat.getBoundingClientRect().width / seat.offsetWidth : 1;
}

/** The slot's animated scale right now (1 when it has none). */
function currentScale(slot: HTMLElement): number {
  const now = Number(getComputedStyle(slot).scale);
  return Number.isFinite(now) && now > 0 ? now : 1;
}

/**
 * A shown card as it rests: the size of its slot's on-screen box, tilt and seat scale included (cards in a hand
 * are tilted a little, so the box is wider than the card), with the slot's current animation scale taken off.
 * The slot is measured, not the card inside it: the card may still be playing its deal animation.
 */
function restingSize(slot: HTMLElement): { width: number; height: number } {
  const box = slot.getBoundingClientRect();
  const k = currentScale(slot);
  return { width: box.width / k, height: box.height / k };
}

const centreOf = (el: Element): Point => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/** On-screen boxes of everything that must stay uncovered (zero-size boxes are hidden things). */
function obstaclesIn(stage: HTMLElement): Rect[] {
  return [...stage.querySelectorAll(OBSTACLES)]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0)
    .map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }));
}

/**
 * Rest every shown card on the felt in front of the player who showed it, covering nothing. All the hands shown
 * right now are laid out together (showDropLayout) from what is on screen: each card is measured where it sits
 * and `--show-x`/`--show-y` carry it to its resting spot (table-show-card.css animates the move); `--show-scale`
 * makes the cards smaller when the felt is too crowded for full-size ones. The seat is scaled on small screens,
 * so offsets are divided by that scale.
 *
 * Safe to run again after a resize, a state change or another player showing: the translate already applied is
 * taken off before a card's home position is read.
 */
export function placeShownCards(stage: HTMLElement): void {
  const box = stage.getBoundingClientRect();
  const seats = [...stage.querySelectorAll<HTMLElement>('.seat')]
    .map((seat) => ({ seat, number: Number(seat.dataset.seat), avatar: seat.querySelector('.avatar-wrap') }))
    .filter((s): s is { seat: HTMLElement; number: number; avatar: Element } => Number.isInteger(s.number) && s.avatar !== null)
    .sort((a, b) => a.number - b.number);
  // Hands in seat order; read every position before writing any variable so a write cannot shift a later read.
  const hands = seats
    .map((s) => ({ ...s, anchor: centreOf(s.avatar), slots: [...s.seat.querySelectorAll<HTMLElement>(SHOWN_SLOT)] }))
    .filter((hand) => hand.slots.length > 0);
  if (!hands.length) return;

  // Each hand is sized from its own cards: the hero's are larger than the others'.
  const sized = hands.map((hand) => {
    const cards = hand.slots.map(restingSize);
    return { width: Math.max(...cards.map((c) => c.width)), height: Math.max(...cards.map((c) => c.height)) };
  });
  const card = { width: Math.max(...sized.map((c) => c.width)), height: Math.max(...sized.map((c) => c.height)) };
  const mode = stage.classList.contains('stage-portrait') ? 'portrait' : 'wide';
  const layout = showDropLayout(
    box,
    hands.map((hand, h) => ({ seat: hand.anchor, count: hand.slots.length, card: sized[h] })),
    card,
    obstaclesIn(stage),
    mode,
    seats.map((s) => centreOf(s.avatar)),
  );

  const placements = hands.flatMap((hand, h) => {
    const k = seatScale(hand.seat);
    return hand.slots.map((slot, i) => {
      const rect = slot.getBoundingClientRect();
      const applied = appliedTranslate(slot);
      const from = { x: rect.left + rect.width / 2 - applied.x * k, y: rect.top + rect.height / 2 - applied.y * k };
      return { slot, offset: showDropOffset(from, layout.spots[h][i], k) };
    });
  });
  for (const { slot, offset } of placements) {
    slot.style.setProperty('--show-x', `${offset.x}px`);
    slot.style.setProperty('--show-y', `${offset.y}px`);
    slot.style.setProperty('--show-scale', String(layout.scale));
  }
}
