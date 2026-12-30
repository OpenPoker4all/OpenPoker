// SPDX-License-Identifier: AGPL-3.0-only
// SQLite confirms every write on disk before it returns, and the game waits while it does.
// These helpers keep that wait to a few writes per hand.

/** Runs `fn` as one write: all of its rows are saved, or none. Joins a transaction that is already open. */
export function writeTogether(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Runs `fn` without waiting for the disk. A crash of the server loses nothing; a power loss may lose the
 * rows written since the last ordinary write, which confirms these too. Only for rows nobody is owed,
 * never for chips, wallets or hands.
 */
export function writeWithoutWaiting(db, fn) {
  if (db.isTransaction) return fn();
  const previous = db.prepare('PRAGMA synchronous').get().synchronous;
  db.exec('PRAGMA synchronous = NORMAL');
  try { return fn(); } finally { db.exec(`PRAGMA synchronous = ${previous}`); }
}
