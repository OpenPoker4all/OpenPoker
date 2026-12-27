// SPDX-License-Identifier: AGPL-3.0-only
// The event log and the rating history keep a row for every hand each bot plays. On 27 December 2026 bots
// had written 99.8% of both, about 230 MB. Bot rows go after a few days; every row of a person is kept.

export const BOT_ROW_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
const BATCH = 2000;

const SOURCES = Object.freeze([
  { table: 'product_events', bot: 'is_bot=1', stamp: (ms) => new Date(ms).toISOString() },
  { table: 'elo_history', bot: 'user_id IN (SELECT user_id FROM play_rotation_bots)',
    stamp: (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19) },
]);

/** Rows are written in time order, so each pass continues from the last row it checked and reads one batch at most. */
export function createBotRowRetention(db, { maxAgeMs = BOT_ROW_RETENTION_MS, batchSize = BATCH } = {}) {
  const sources = SOURCES.map(({ table, bot, stamp }) => {
    const next = db.prepare(`SELECT id, created_at AS at FROM ${table} WHERE id>? ORDER BY id LIMIT ?`);
    const remove = db.prepare(`DELETE FROM ${table} WHERE id>? AND id<=? AND ${bot}`);
    let checked = 0;
    return (nowMs) => {
      const cutoff = stamp(nowMs - maxAgeMs);
      const rows = next.all(checked, batchSize);
      const young = rows.findIndex((row) => row.at >= cutoff);
      const last = (young < 0 ? rows : rows.slice(0, young)).at(-1);
      if (!last) return 0;
      const removed = Number(remove.run(checked, last.id).changes);
      checked = last.id;
      return removed;
    };
  });
  /** Removes at most one batch from each table; returns how many rows went. */
  return { prune: (nowMs) => sources.reduce((total, prune) => total + prune(nowMs), 0) };
}
