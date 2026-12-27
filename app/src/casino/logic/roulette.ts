// Roulette layout and the physics of one spin. The server draws the number; this only shows it.
import { pockets, step } from '../../lib/rouletteWheel.ts';
import type { Placed } from './bets.ts';
import { spotTotals } from './bets.ts';

export const REDS: ReadonlySet<number> = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const colorOf = (n: number): 'green' | 'red' | 'black' => (n === 0 ? 'green' : REDS.has(n) ? 'red' : 'black');

/** Outside bets: server kind, label, and what the bet pays on top of the stake. */
export const OUTSIDE = Object.freeze([
  { kind: 'dozen1', label: '1st 12', odds: '2:1' }, { kind: 'dozen2', label: '2nd 12', odds: '2:1' }, { kind: 'dozen3', label: '3rd 12', odds: '2:1' },
  { kind: 'low', label: '1-18', odds: '1:1' }, { kind: 'even', label: 'Even', odds: '1:1' }, { kind: 'red', label: 'Red', odds: '1:1' },
  { kind: 'black', label: 'Black', odds: '1:1' }, { kind: 'odd', label: 'Odd', odds: '1:1' }, { kind: 'high', label: '19-36', odds: '1:1' },
  { kind: 'column1', label: 'Column 1', odds: '2:1' }, { kind: 'column2', label: 'Column 2', odds: '2:1' }, { kind: 'column3', label: 'Column 3', odds: '2:1' },
]);

export const numberSpot = (n: number): string => `n${n}`;
export const spotLabel = (spot: string): string => OUTSIDE.find((o) => o.kind === spot)?.label ?? spot.slice(1);

const COVERS: Readonly<Record<string, (n: number) => boolean>> = Object.freeze({
  red: (n) => REDS.has(n), black: (n) => n > 0 && !REDS.has(n), even: (n) => n > 0 && n % 2 === 0, odd: (n) => n % 2 === 1,
  low: (n) => n >= 1 && n <= 18, high: (n) => n >= 19,
  dozen1: (n) => n >= 1 && n <= 12, dozen2: (n) => n >= 13 && n <= 24, dozen3: (n) => n >= 25,
  column1: (n) => n > 0 && n % 3 === 1, column2: (n) => n > 0 && n % 3 === 2, column3: (n) => n > 0 && n % 3 === 0,
});

/** Whether a spot on the layout wins when `n` lands. */
export const spotWins = (spot: string, n: number): boolean => (COVERS[spot] ? COVERS[spot](n) : spot === numberSpot(n));

export type RouletteBet = Readonly<{ kind: string; value: number | null; amount: number }>;

export function toRequest(placed: Placed): readonly RouletteBet[] {
  return Object.entries(spotTotals(placed)).map(([spot, amount]) => (
    COVERS[spot] ? { kind: spot, value: null, amount } : { kind: 'number', value: Number(spot.slice(1)), amount }
  ));
}

export const SPIN_MS = 5200;
const WHEEL_TURN = 300; // degrees the wheel itself turns during a spin
const BALL_TURNS = 9;
const RIM = 1;
const POCKET = 0.66;
const DROP_AT = 0.62; // share of the spin the ball stays on the rim

const easeOut = (t: number, power: number): number => 1 - (1 - t) ** power;

export type BallFrame = Readonly<{ wheel: number; ball: number; radius: number }>;

/**
 * Angles (degrees, clockwise from the top) and ball distance from the centre at `progress` 0..1. The ball
 * runs against the wheel, falls off the rim, bounces, and ends in the pocket the server drew.
 */
export function spinFrame(result: number, startWheel: number, progress: number): BallFrame {
  const index = pockets.indexOf(result);
  if (index < 0) throw new Error('Invalid wheel result');
  const t = Math.min(1, Math.max(0, progress));
  const wheel = startWheel + WHEEL_TURN * easeOut(t, 2);
  const finalBall = startWheel + WHEEL_TURN + index * step;
  const locked = Math.min(1, t / 0.93);
  // After the ball locks into its pocket it travels with the wheel.
  const lag = startWheel + WHEEL_TURN - wheel;
  const ball = finalBall - lag * easeOut(locked, 6) + BALL_TURNS * 360 * (1 - easeOut(locked, 2.6));
  if (t <= DROP_AT) return { wheel, ball, radius: RIM };
  const fall = (t - DROP_AT) / (1 - DROP_AT);
  const bounce = Math.abs(Math.cos(fall * Math.PI * 3.5)) * (1 - fall) ** 2.2;
  return { wheel, ball, radius: POCKET + (RIM - POCKET) * bounce };
}
