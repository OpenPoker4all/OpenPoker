// A tournament whose start passed with nobody registered is retired, so the lobby never lists
// a "registering" event from yesterday. Only empty events: no entry means nothing to refund.
// Final phases wait for qualifiers and Flip & Go has its own flight clock, so both are skipped.

export const STALE_EMPTY_EVENT_MS = 6 * 60 * 60 * 1000;

export function isStaleEmptyEvent(t, nowMs) {
  if (!t || t.status !== 'registering' || Number(t.entrants) !== 0) return false;
  if (t.phase_type === 'final' || t.ruleset === 'play_flip_go') return false;
  const start = Date.parse(t.start_at);
  return Number.isFinite(start) && nowMs - start > STALE_EMPTY_EVENT_MS;
}
