// SPDX-License-Identifier: AGPL-3.0-only
// How many players one tournament can seat at once. Registration stops there, so no event may promise more.

/** Tables one event can open. */
export const MAX_FLIGHTS = 24;
/** Seats per tournament flight. */
export const TOURNAMENT_SEATS = 6;
export const MAX_TOURNAMENT_PLAYERS = TOURNAMENT_SEATS * MAX_FLIGHTS;
export const PLAYER_LIMIT_ERROR = `Maximum players must be a whole number from 2 to ${MAX_TOURNAMENT_PLAYERS}.`;

/** The limit asked for, the most an event can seat when none was, or null when it is not possible. */
export function playerLimit(value) {
  const limit = value ?? MAX_TOURNAMENT_PLAYERS;
  return Number.isSafeInteger(limit) && limit >= 2 && limit <= MAX_TOURNAMENT_PLAYERS ? limit : null;
}

/** Open events saved with a higher limit show the real one. Flip & Go counts seats per flight, so it keeps its own. */
export function lowerOpenPlayerLimits(db) {
  db.prepare(`UPDATE tournaments SET max_players=? WHERE max_players>? AND status IN ('registering','running') AND COALESCE(ruleset,'')<>'play_flip_go'`)
    .run(MAX_TOURNAMENT_PLAYERS, MAX_TOURNAMENT_PLAYERS);
}
