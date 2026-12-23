// SPDX-License-Identifier: AGPL-3.0-only
// The lobby's "Recent winners": the newest recorded wins in public tournaments.
// They come only from the wallet ledger, so an empty list means nobody has won lately and
// the lobby hides the block. Scheduled bots do win events; their rows carry isBot.

export const RECENT_WINNERS_LIMIT = 5;
export const RECENT_WINNERS_DAYS = 30;

// PLAY entries are whole chips; every other prize is already in cents.
const PLAY_CHIP_CENTS = 100;

/** Needs the `play_rotation_bots` table, so create it after the play rotation. */
export function createRecentWinners(db) {
  const newest = db.prepare(`SELECT u.nick, x.amount, x.currency,
      EXISTS(SELECT 1 FROM play_rotation_bots b WHERE b.user_id = u.id) AS bot
    FROM transactions x
    JOIN users u ON u.id = x.user_id
    JOIN tournaments t ON t.id = x.tournament_id
    WHERE x.kind = 'tourney_win' AND x.amount > 0 AND x.created_at >= datetime('now', ?)
      AND t.private = 0 AND t.chip_economy = 0
      AND u.banned = 0 AND u.deleted_at IS NULL
    ORDER BY x.id DESC LIMIT ?`);

  /** @returns {{ nick: string, amount: number, isBot: boolean }[]} newest first, amounts in cents */
  function list(limit = RECENT_WINNERS_LIMIT) {
    return newest.all(`-${RECENT_WINNERS_DAYS} days`, limit).map((row) => ({
      nick: row.nick,
      amount: Number(row.amount) * (row.currency === 'PLAY' ? PLAY_CHIP_CENTS : 1),
      isBot: Boolean(row.bot),
    }));
  }

  return Object.freeze({ list });
}
