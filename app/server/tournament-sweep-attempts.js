// SPDX-License-Identifier: AGPL-3.0-only
// The tournament scheduler handles every registering event in one sweep: it starts, fills, applies
// house rules to or cancels each one as it falls due. An event whose step fails, for example because
// its organizer's billing refuses the entrant fee, must not stop the events after it or the upkeep
// that follows. It is left as it was and tried again on the next sweep.
export function createSweepAttempts({ report = console.error } = {}) {
  let reported = new Map(); // event id -> the reason last reported
  function attempt(eventId, step) {
    try {
      step();
      return true;
    } catch (error) {
      const reason = String(error?.code || error?.message || error);
      if (reported.get(eventId) !== reason) {
        reported = new Map(reported).set(eventId, reason);
        report('tournament sweep: event deferred', eventId, error);
      }
      return false;
    }
  }
  // A reason stays reported for as long as its event is still waiting, so an event that fails, has
  // nothing to do for a sweep and then fails the same way is one report. Events that have left the
  // sweep (started, cancelled) are forgotten here.
  function forgetExcept(waitingEventIds) {
    const waiting = new Set(waitingEventIds);
    reported = new Map([...reported].filter(([eventId]) => waiting.has(eventId)));
  }
  return { attempt, forgetExcept };
}
