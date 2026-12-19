// SPDX-License-Identifier: AGPL-3.0-only
// The tournament scheduler starts every due event in one sweep. An event that cannot start, for
// example because its organizer's billing refuses the entrant fee, must not stop the events after
// it or the upkeep that follows. It stays registering and is tried again on the next sweep.
export function createStartAttempts({ report = console.error } = {}) {
  const reported = new Map(); // event id -> the reason last reported
  return function attempt(eventId, start) {
    try {
      const started = start();
      reported.delete(eventId);
      return started;
    } catch (error) {
      const reason = String(error?.code || error?.message || error);
      // The sweep runs every few seconds: report a stuck event once per reason, not on every pass.
      if (reported.get(eventId) !== reason) {
        reported.set(eventId, reason);
        report('tournament start deferred', eventId, error);
      }
      return false;
    }
  };
}
