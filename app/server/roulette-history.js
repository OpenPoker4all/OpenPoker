// SPDX-License-Identifier: AGPL-3.0-only
// What a player staked and was paid on each roulette spin. The wallet ledger keeps only the difference.

export const ROULETTE_HISTORY_LIMIT = 50;
const COLUMNS = 'id, number, stake, payout, created_at';

export function ensureRouletteHistorySchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS roulette_spins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    number INTEGER NOT NULL CHECK (number BETWEEN 0 AND 36),
    stake INTEGER NOT NULL CHECK (stake > 0),
    payout INTEGER NOT NULL CHECK (payout >= 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_roulette_spins_user ON roulette_spins(user_id, id)`);
}

/** Call inside the write that settles the wager, so a spin and its money are saved together or not at all. */
export function recordRouletteSpin(db, userId, { number, stake, payout }) {
  return db.prepare(`INSERT INTO roulette_spins (user_id, number, stake, payout) VALUES (?, ?, ?, ?) RETURNING ${COLUMNS}`).get(userId, number, stake, payout);
}

/** The player's latest spins, newest first. */
export function listRouletteSpins(db, userId) {
  return db.prepare(`SELECT ${COLUMNS} FROM roulette_spins WHERE user_id = ? ORDER BY id DESC LIMIT ?`).all(userId, ROULETTE_HISTORY_LIMIT);
}
