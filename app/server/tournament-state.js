/**
 * Durable tournament-room snapshots. Kept separate from index.js so the
 * room-owner boundary can be tested without a live server and moved behind a
 * dedicated service later.
 */

/** A flight with a hand in progress cannot produce a consistent snapshot. */
export function roomHasHandInProgress(room, liveTables) {
  return !!room?.flights?.some((flight) => liveTables?.get(flight.id)?.table?.handInProgress?.());
}

/**
 * Persist one room snapshot after a settled hand. Returns a compact result the
 * admin endpoint can show; a mid-hand or finished room is skipped rather than
 * writing an inconsistent state.
 */
export function saveRoomSnapshot(room, { liveTables, db, now = Date.now(), voidLiveHands = false } = {}) {
  if (!room || room.winner) return { ok: false, reason: 'finished' };
  if (!voidLiveHands && roomHasHandInProgress(room, liveTables)) return { ok: false, reason: 'hand in progress' };
  const state = voidLiveHands ? room.snapshot({ voidLiveHands: true }) : room.snapshot();
  // Battle has a fixed field. A partially restored room must not replace the
  // last complete checkpoint, even during a shutdown with live hands.
  if (room.tournament?.mysteryBattle && state.entrants > 0) {
    const finished = new Set((state.finished || []).map(p => p.id));
    const seated = new Set();
    for (const flight of state.flights || []) {
      for (const player of flight.players || []) {
        // A newly ranked bust may still occupy a zero-stack seat until the next tick.
        if (seated.has(player.id) || (finished.has(player.id) && player.stack !== 0)) {
          return { ok: false, reason: 'duplicate Battle player' };
        }
        seated.add(player.id);
      }
    }
    if (new Set([...finished, ...seated]).size !== state.entrants) return { ok: false, reason: 'incomplete Battle field' };
  }
  state.savedAt = now;
  const json = JSON.stringify(state);
  db.prepare(`INSERT INTO tourney_state (tournament_id, state, updated_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(tournament_id) DO UPDATE SET state = excluded.state, updated_at = datetime('now')`)
    .run(room.id, json);
  const players = (state.flights || []).reduce((sum, flight) => sum + (flight.players?.length || 0), 0);
  return { ok: true, at: now, bytes: Buffer.byteLength(json), players };
}

/** Read a room snapshot row; null when missing or malformed. */
export function loadRoomSnapshot(db, tournamentId) {
  try {
    const row = db.prepare('SELECT state FROM tourney_state WHERE tournament_id = ?').get(tournamentId);
    if (!row?.state) return null;
    return JSON.parse(row.state);
  } catch {
    return null;
  }
}

/** Remove a completed/disposed room's snapshot. */
export function deleteRoomSnapshot(db, tournamentId) {
  try { db.prepare('DELETE FROM tourney_state WHERE tournament_id = ?').run(tournamentId); } catch { /* best effort */ }
}

/** Runs `fn` as one database step, joining a step that is already open. A throw rolls it back. */
export function oneStep(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * A funded Mystery envelope leaves the pool when it is drawn. `credit` pays it and `save` saves
 * the room without it (true when written): one step, so "paid" and "still undrawn" can never
 * both be on disk. A stop between two separate saves restored the envelope and it was paid again
 * to the champion. A throw leaves the draw unpaid, and the table retries the same draw.
 */
export function commitMysteryDraw(db, { credit, save }) {
  return oneStep(db, () => {
    credit();
    if (!save()) throw new Error('The Mystery draw could not be saved; it will be retried.');
  });
}
