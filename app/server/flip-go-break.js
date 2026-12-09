// The field finishes hands already underway at :55, then rests for five minutes.
const HOUR = 60 * 60_000;
function nextBoundary(now) {
  const boundary = Math.floor(now / HOUR) * HOUR + 55 * 60_000;
  return boundary > now ? boundary : boundary + HOUR;
}

export function goBreakBlocksDeal(tournament, now, handInProgress) {
  if (!tournament.flipGoFinal) return false;
  const state = tournament.goBreak ??= {due:nextBoundary(now), until:null};
  if (now < state.due) return false;
  if (state.until === null) {
    if (handInProgress()) return true;
    state.until = now + 5 * 60_000;
    // Every table reads this shared clock. Shift once, including across restore.
    if (Number.isFinite(tournament.levelStartedAt)) tournament.levelStartedAt += 5 * 60_000;
  }
  if (now < state.until) return true;
  state.due = nextBoundary(now);
  state.until = null;
  return false;
}

export function holdForGoBreak(room, table, now, scheduleRetry) {
  if (!goBreakBlocksDeal(room.tournament, now, () => room.anyHandInProgress())) return false;
  if (scheduleRetry) table.nextHandAt = room.tournament.goBreak.until ?? now + 1000;
  return true;
}
