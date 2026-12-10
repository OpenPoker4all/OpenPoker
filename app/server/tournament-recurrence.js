// House tournaments (the public schedule nobody owns) repeat daily. An event that
// reaches its start with nobody registered moves to the same time the next day
// instead of starting empty, and one already stuck running with no players goes
// back to registering. One that ran and completed comes back registering at its
// next daily start once its results room has closed. Pure functions; index.js applies them.

import { isShowcaseId } from './showcase-tournaments.js';

export const DAY_MS = 24 * 60 * 60_000;

/** Public, unowned, play-money and not a demo or rotation event: the schedule the site keeps itself. */
export function isHouseEvent(t) {
  return !!t && !t.ruleset && !t.private && t.owner_id == null && !t.chip_economy
    && !isShowcaseId(t.id) && !String(t.id || '').startsWith('play-rotation-');
}

/** The first daily repeat of `startAt` that is after `now`, keeping the time of day. */
export function nextDailyStart(startAt, now, period = DAY_MS) {
  const start = Date.parse(startAt);
  if (!Number.isFinite(start)) return new Date(now + period).toISOString();
  if (start > now) return new Date(start).toISOString();
  const periods = Math.floor((now - start) / period) + 1;
  return new Date(start + periods * period).toISOString();
}

/**
 * A house event that cannot fill one table may deal its players in against bots
 * only when nothing real is at stake: no prize money (guarantee or buy-ins), no
 * satellite seat and no bounties. Otherwise bots would carry a lone player to a
 * prize the real field never paid for.
 */
export function canTopUpWithBots(t, prizePool) {
  return isHouseEvent(t) && !(Number(prizePool) > 0) && t.mode !== 'SATELLITE' && !(Number(t.bounty) > 0);
}

/**
 * What the scheduler does with one house event this tick.
 * - 'start': due, with real registrants.
 * - 'reschedule': due (registering) with nobody registered, or running and never
 *   entered by a real player (it started empty): back to registering at the next
 *   daily start.
 * - 'complete': running, real players took part, and none is left in the live
 *   room (only bots remain): close it so it does not run on forever.
 * - 'recur': completed, and its room (the results on show) has closed: back to
 *   registering at the next daily start, a fresh event.
 * - null: leave it alone. A running event whose room is not loaded is never
 *   judged, since its players cannot be seen.
 *
 * @param {object} t tournament row
 * @param {{ now: number, registrants: number, humansSeated: number, hadHumans?: boolean, roomLoaded?: boolean }} state
 */
export function houseEventAction(t, { now, registrants, humansSeated, hadHumans = false, roomLoaded = false }) {
  if (!isHouseEvent(t)) return null;
  const start = Date.parse(t.start_at);
  if (t.status === 'registering') {
    if (!Number.isFinite(start) || start > now) return null;
    return registrants > 0 ? 'start' : 'reschedule';
  }
  if (t.status === 'completed') return roomLoaded ? null : 'recur';
  if (t.status !== 'running' || registrants > 0 || humansSeated > 0) return null;
  if (!hadHumans) return 'reschedule';
  return roomLoaded ? 'complete' : null;
}
