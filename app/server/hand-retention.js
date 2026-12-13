// Bot-only hand histories (showcase events, bot-filled tables) are pruned after a day.
// They were 98.5% of saved hands on 2026-12-06 and filled the live disk.
// A hand is bot-only when every seat still in it is marked isBot === true. Hands a person
// played, hands a report points at, and rows whose players cannot be read are always kept.

export const BOT_HAND_RETENTION_MS = 24 * 60 * 60 * 1000;
export const BOT_HAND_PRUNE_EVERY_MS = 5 * 60 * 1000;
export const BOT_HAND_PRUNE_BATCH = 2000;

const BOT_ONLY = `json_valid(h.players) AND json_array_length(h.players) > 0
  AND NOT EXISTS (
    SELECT 1 FROM json_each(h.players) seat
    WHERE COALESCE(json_extract(seat.value, '$.inHand'), 1) != 0
      AND COALESCE(json_extract(seat.value, '$.isBot'), 0) != 1
  )
  AND EXISTS (
    SELECT 1 FROM json_each(h.players) seat
    WHERE COALESCE(json_extract(seat.value, '$.inHand'), 1) != 0
  )`;

const toSqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

export function createHandRetention(db, { maxAgeMs = BOT_HAND_RETENTION_MS, batchSize = BOT_HAND_PRUNE_BATCH } = {}) {
  if (!Number.isFinite(maxAgeMs) || maxAgeMs < 0) throw new Error('maxAgeMs must be a non-negative number.');
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new Error('batchSize must be a positive integer.');
  const hasReports = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reports'").get());
  const keepReported = hasReports ? 'AND (h.hand_id IS NULL OR NOT EXISTS (SELECT 1 FROM reports r WHERE r.hand_id = h.hand_id))' : '';
  // Unfinished tournaments need every hand for recovery and settlement.
  // Continuous showcase games still use the ordinary bot retention window.
  const hasTournaments = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tournaments'").get();
  const keepRunning = hasTournaments ? `AND NOT EXISTS (
    SELECT 1 FROM tournaments t WHERE t.id = h.tournament_id
      AND t.status = 'running' AND t.id NOT GLOB 'showcase-*'
  )` : '';
  const remove = db.prepare(`DELETE FROM hands WHERE id IN (
    SELECT h.id FROM hands h WHERE h.created_at < ? ${keepRunning} AND ${BOT_ONLY} ${keepReported} ORDER BY h.id LIMIT ?
  )`);

  /** Deletes up to one batch of bot-only hands older than the window; returns how many. */
  function prune(nowMs) {
    return Number(remove.run(toSqlTime(nowMs - maxAgeMs), batchSize).changes);
  }

  return { prune };
}
