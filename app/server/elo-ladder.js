// SPDX-License-Identifier: AGPL-3.0-only
// The ELO ladder: only players with a settled hand are on it, and a rank counts the whole ladder,
// not just the listed top.
const LISTED = 50;

// Equal ratings list people before bots.
const BOT = 'EXISTS (SELECT 1 FROM play_rotation_bots b WHERE b.user_id = u.id)';

const RATED = {
  all: { from: 'users u', rating: 'u.elo', where: 'EXISTS (SELECT 1 FROM elo_ratings r WHERE r.user_id = u.id)', args: [] },
  game: (game) => ({ from: 'users u JOIN elo_ratings e ON e.user_id = u.id AND e.game = ?', rating: 'e.elo', where: '1', args: [game] }),
};

/** @param {{ game: string | null, userId: number | null }} query `game` null is the overall rating. */
export function eloLadder(db, { game, userId }) {
  const { from, rating, where, args } = game ? RATED.game(game) : RATED.all;
  const rated = `FROM ${from} WHERE u.deleted_at IS NULL AND u.banned = 0 AND ${where}`;
  const leaders = db.prepare(`SELECT u.id, u.nick, u.avatar, u.vip_level, ${rating} AS elo, ${BOT} AS isBot ${rated} ORDER BY ${rating} DESC, isBot, u.nick, u.id LIMIT ${LISTED}`).all(...args);
  const total = db.prepare(`SELECT COUNT(*) AS n ${rated}`).get(...args).n;
  const mine = userId ? db.prepare(`SELECT u.nick, ${rating} AS elo, ${BOT} AS isBot ${rated} AND u.id = ?`).get(...args, userId) : null;
  const ahead = mine && db.prepare(`SELECT COUNT(*) AS n ${rated} AND (${rating} > ? OR (${rating} = ? AND (${BOT}, u.nick, u.id) < (?, ?, ?)))`)
    .get(...args, mine.elo, mine.elo, mine.isBot, mine.nick, userId).n;
  return { leaders, rated: total, rank: mine ? ahead + 1 : null };
}
