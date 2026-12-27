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
