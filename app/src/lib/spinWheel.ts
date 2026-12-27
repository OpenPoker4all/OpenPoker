// The Jackpot SNG prize wheel: the server draws the multiplier, the wheel turns until that slice is under the pointer.
export const SPIN_WHEEL_MULTIPLIERS: readonly number[] = Object.freeze([2, 10, 3, 50, 4, 100, 5, 20000]);
export const SPIN_TURN_MS = 2700;
const SLICE = 360 / SPIN_WHEEL_MULTIPLIERS.length;
const TURNS = 5;

/** Degrees the wheel turns, clockwise, so `multiplier` stops at the top. Null when the wheel has no such slice. */
export function wheelTurn(multiplier: number, wheel: readonly number[] = SPIN_WHEEL_MULTIPLIERS): number | null {
  const slice = wheel.indexOf(multiplier);
  return slice < 0 ? null : TURNS * 360 - slice * (360 / wheel.length);
}

/** The outline of one slice, centred on the top, for a circle of radius `r` around 0,0. */
export function slicePath(r: number): string {
  const half = (SLICE / 2) * (Math.PI / 180);
  const x = Math.sin(half) * r;
  const y = -Math.cos(half) * r;
  return `M0 0L${-x} ${y}A${r} ${r} 0 0 1 ${x} ${y}Z`;
}
export const sliceAngle = (index: number): number => index * SLICE;
