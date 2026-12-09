// Today's biggest slot win per game, for the "Best today" line on each Slots tile.
// Grouped in SQL so a game's best still shows when it is not among the casino's top wins.

/** `{ 'Disco Cat': 90000, ... }` in cents, for games with a win today (UTC day). */
export function slotBestToday(db, games) {
  const best = db.prepare(`
    SELECT MAX(amount) AS amount FROM transactions
    WHERE currency = 'USD' AND kind = 'slots' AND amount > 0 AND created_at >= date('now')
      AND memo LIKE ?`);
  const out = {};
  for (const { name } of games) {
    const row = best.get(`Slots ${name} win %`);
    if (row?.amount > 0) out[name] = row.amount;
  }
  return out;
}
