// Turn-indicator urgency (native PlayerTurnEffect3D, REA six-seat-turn-indicator and
// aof-turn-urgency): every actor's glow blinks at a 500 ms half-period; only the viewer's
// own seat turns urgent (tint #ff7f7f, 200 ms half-period) in its final five seconds.

export const URGENT_SECONDS = 5;

/** Seat class suffix for the acting seat; urgency is shown to the acting player only. */
export function turnUrgencyClass(secondsLeft: number | null | undefined, isMe: boolean): string {
  if (!isMe || secondsLeft == null || secondsLeft > URGENT_SECONDS) return '';
  return ' urgent';
}

/** Native PlayerTimeBank3D shows the Time bank button only in the final ten seconds. */
export const TIME_BANK_SECONDS = 10;

export function timeBankOffered(t: { myTurn: boolean; secondsLeft: number | null | undefined; used: boolean }): boolean {
  return t.myTurn && !t.used && t.secondsLeft != null && t.secondsLeft <= TIME_BANK_SECONDS;
}

/**
 * The card squeeze hides the action bar. On the viewer's own turn it hands the clock back
 * at ten seconds, so peeling cards can never run the decision timer out.
 */
export const SQUEEZE_YIELD_SECONDS = 10;

export function squeezeShouldYield(t: { myTurn: boolean; secondsLeft: number | null | undefined }): boolean {
  return t.myTurn && t.secondsLeft != null && t.secondsLeft <= SQUEEZE_YIELD_SECONDS;
}

/**
 * Featured final table: what is left of a finalist's chess clock right now. While it is
 * running, the time since it started is already spent. null when the table has no chess clock.
 */
export function chessClockLeftMs(t: { clockMs: number | null | undefined; running?: { startedAt: number } | null; now: number }): number | null {
  if (typeof t.clockMs !== 'number') return null;
  const used = t.running ? Math.max(0, t.now - t.running.startedAt) : 0;
  return Math.max(0, t.clockMs - used);
}

/** Minutes and seconds, rounded up so the display reaches 0:00 only when nothing is left. */
export function clockLabel(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
