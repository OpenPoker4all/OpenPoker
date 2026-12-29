/** Where the suit marks sit on a playing card, in a 100 by 140 card. Marks below the middle point down. */
export type Pip = Readonly<{ x: number; y: number }>;

const LEFT = 36;
const MID = 50;
const RIGHT = 64;
const TOP = 30;
const BOTTOM = 110;
const CENTRE = 70;
const UPPER = 56.5;
const LOWER = 83.5;

const row = (y: number): readonly Pip[] => [{ x: LEFT, y }, { x: RIGHT, y }];
const mid = (y: number): Pip => ({ x: MID, y });
const corners = [...row(TOP), ...row(BOTTOM)];
const fourRows = [...corners, ...row(UPPER), ...row(LOWER)];

const PIPS: Readonly<Record<string, readonly Pip[]>> = Object.freeze({
  2: [mid(TOP), mid(BOTTOM)],
  3: [mid(TOP), mid(CENTRE), mid(BOTTOM)],
  4: corners,
  5: [...corners, mid(CENTRE)],
  6: [...corners, ...row(CENTRE)],
  7: [...corners, ...row(CENTRE), mid(50)],
  8: [...corners, ...row(CENTRE), mid(50), mid(90)],
  9: [...fourRows, mid(CENTRE)],
  T: [...fourRows, mid(43), mid(97)],
});

export const pipsOf = (rank: string): readonly Pip[] => PIPS[rank] ?? [];
export const isPipDown = (pip: Pip): boolean => pip.y > CENTRE;
/** What is printed in the corner. */
export const cornerOf = (rank: string): string => (rank === 'T' ? '10' : rank);
/** Hands keep room for this many cards, so the first cards land where they stay. */
export const cardPlaces = (dealt: number, slots: number): number => Math.max(dealt, slots);

/** Suit marks as path outlines in a 24 by 24 box. */
export const SUIT_SHAPES: Readonly<Record<string, string>> = Object.freeze({
  h: 'M12 21.5C5 15.5 2 11.8 2 8 2 5 4.3 3 6.9 3 9.1 3 11 4.3 12 6.4 13 4.3 14.9 3 17.1 3 19.7 3 22 5 22 8 22 11.8 19 15.5 12 21.5Z',
  d: 'M12 1.5C14 5.5 17 9 20 12 17 15 14 18.5 12 22.5 10 18.5 7 15 4 12 7 9 10 5.5 12 1.5Z',
  s: 'M12 2C14 6 21 9.5 21 14.2 21 17 19 18.8 16.7 18.8 15 18.8 13.6 18 12.8 16.7 13 19.3 13.8 21 15.5 22H8.5C10.2 21 11 19.3 11.2 16.7 10.4 18 9 18.8 7.3 18.8 5 18.8 3 17 3 14.2 3 9.5 10 6 12 2Z',
  c: 'M12 2A4.7 4.7 0 0 0 7.8 8.8 4.7 4.7 0 1 0 11.2 16C11.1 19 10.3 20.9 8.5 22H15.5C13.7 20.9 12.9 19 12.8 16A4.7 4.7 0 1 0 16.2 8.8 4.7 4.7 0 0 0 12 2Z',
});
