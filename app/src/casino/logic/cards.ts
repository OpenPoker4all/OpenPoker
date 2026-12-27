/** How casino cards move, in milliseconds. The styles and the rounds both read these, so they cannot drift apart. */
export const CARD = Object.freeze({
  slide: 800, // from the shoe to its place
  flip: 900, // turning over
  openAt: 520, // a card dealt face up starts to turn as it lands
  gap: 650, // before the next card leaves the shoe
});
/** From leaving the shoe until a card dealt face up can be read. */
export const OPEN_CARD_MS = CARD.openAt + CARD.flip;
/** A card that is turning can be read a little after its edge passes. */
export const READ_FLIP_MS = Math.round(CARD.flip * 0.7);
