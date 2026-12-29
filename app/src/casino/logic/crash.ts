// The Crash curve, matching server/crash-round.js. The server decides every round; the page draws between replies.

const GROWTH_MS = 1800;

/** Multiplier in hundredths after `elapsedMs` of flight. */
export const hundredthsAt = (elapsedMs: number): number => Math.max(100, Math.floor(100 * Math.exp(Math.max(0, elapsedMs) / GROWTH_MS)));
export const elapsedFor = (multiplier: number): number => Math.log(Math.max(1, multiplier)) * GROWTH_MS;
/** The multiplier on screen: the server's exact figure once the round is over, the drawn curve before that. */
export const multiplierText = (final: number | null, elapsedMs: number): string => `${(final ?? hundredthsAt(elapsedMs) / 100).toFixed(2)}×`;
export const cashValue = (bet: number, hundredths: number): number => Math.floor((bet * hundredths) / 100);

export type CrashView = Readonly<{ seconds: number; top: number }>;

/** Axis range that keeps the rocket inside the frame while the round climbs. */
export function viewFor(elapsedMs: number): CrashView {
  return { seconds: Math.max(4, (elapsedMs / 1000) * 1.25), top: Math.max(2, 1 + (hundredthsAt(elapsedMs) / 100 - 1) * 1.35) };
}

/** Point on the curve as fractions of the plot (0,0 bottom left). */
export function pointAt(elapsedMs: number, view: CrashView): Readonly<{ x: number; y: number }> {
  return { x: elapsedMs / 1000 / view.seconds, y: (Math.exp(elapsedMs / GROWTH_MS) - 1) / (view.top - 1) };
}
