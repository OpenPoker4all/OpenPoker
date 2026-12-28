// SPDX-License-Identifier: AGPL-3.0-only
/** Finds hands by time without an index on it: hands are stored in the order they end. */
export const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

/** The newest hand dealt before `time`, or 0. */
export function handRowBefore(db, time) {
  const handFrom = db.prepare('SELECT id, created_at FROM hands WHERE id >= ? ORDER BY id LIMIT 1');
  const limit = sqlTime(time);
  let low = 0, high = Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM hands').get().id) + 1; // Every hand up to `low` is older, every one from `high` is not.
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const hand = handFrom.get(middle);
    if (hand && hand.id < high && hand.created_at < limit) low = Number(hand.id);
    else high = middle;
  }
  return low;
}
