import { TROPHIES } from './trophies.js';

/**
 * Cross-room leaderboard (`GET /api/leaderboard?metric=trophies|vip|elo|xp`).
 *
 * One ranked list per metric over every active player: VIP points, the cross-room Elo stored on
 * `users.elo`, or XP. The default, Play Money trophies, ranks like a medal table (see rankTrophyHolders). Ties break by nick so the order is stable. Banned and
 * deleted accounts never appear. The caller's own rank is computed with the same ordering,
 * so it is correct even when they sit outside the top 50.
 */

export const LEADERBOARD_METRICS = Object.freeze(['trophies', 'vip', 'elo', 'xp']);
export const DEFAULT_METRIC = 'trophies';
export const LEADERBOARD_SIZE = 50;
const SQL_METRICS = Object.freeze(['vip', 'elo', 'xp']);

// Fixed SQL expressions per metric; the metric name never reaches SQL as text.
const METRIC_SQL = Object.freeze({
  vip: 'vip_points',
  elo: 'COALESCE(elo, 1000)',
  xp: 'xp',
});

const ACTIVE = 'banned = 0 AND deleted_at IS NULL';
// As on the ELO page (elo-ladder.js): a player joins the ELO ranking with their first rated hand.
const LISTED = Object.freeze({ vip: ACTIVE, xp: ACTIVE, elo: `${ACTIVE} AND EXISTS (SELECT 1 FROM elo_ratings r WHERE r.user_id = users.id)` });

/** The metric for a query value: `null`/empty means the default, anything unknown is `null`. */
export function parseMetric(raw) {
  if (raw == null || raw === '') return DEFAULT_METRIC;
  const metric = String(raw).toLowerCase();
  return LEADERBOARD_METRICS.includes(metric) ? metric : null;
}

const TROPHY_RANK = new Map(TROPHIES.map((t) => [t.id, t.rank]));

/**
 * Order trophy holders like a medal table: the most valuable trophy first, then how many of it,
 * then the next trophy down. One 9,500 trophy beats any number of 5,000 trophies. Equal holders
 * break by nick. `counts` is one row per user and trophy kind.
 */
export function rankTrophyHolders(counts) {
  const byUser = new Map();
  for (const row of counts) {
    const tier = TROPHY_RANK.get(row.kind);
    if (tier === undefined) continue;
    const holder = byUser.get(row.user_id) ?? { userId: row.user_id, nick: row.nick, tiers: new Array(TROPHIES.length).fill(0) };
    holder.tiers[tier] += Number(row.n) || 0;
    byUser.set(row.user_id, holder);
  }
  const compare = (a, b) => {
    for (let i = TROPHIES.length - 1; i >= 0; i--) if (a.tiers[i] !== b.tiers[i]) return b.tiers[i] - a.tiers[i];
    return a.nick < b.nick ? -1 : a.nick > b.nick ? 1 : 0;
  };
  return [...byUser.values()].sort(compare).map((h) => {
    const best = h.tiers.findLastIndex((n) => n > 0);
    return Object.freeze({
      userId: h.userId,
      best: TROPHIES[best].id,
      trophies: h.tiers.reduce((sum, n) => sum + n, 0),
      value: h.tiers.reduce((sum, n, i) => sum + n * TROPHIES[i].points, 0),
    });
  });
}

export function createLeaderboard(db) {
  const top = Object.fromEntries(SQL_METRICS.map((m) => [m, db.prepare(
    `SELECT id, nick, avatar, vip_level, vip_points, xp, trophy_points, COALESCE(elo, 1000) AS elo, ${METRIC_SQL[m]} AS value
       FROM users WHERE ${LISTED[m]}
       ORDER BY value DESC, nick ASC LIMIT ${LEADERBOARD_SIZE}`)]));
  const mine = Object.fromEntries(SQL_METRICS.map((m) => [m, db.prepare(
    `SELECT nick, ${METRIC_SQL[m]} AS value FROM users WHERE id = ? AND ${LISTED[m]}`)]));
  const ahead = Object.fromEntries(SQL_METRICS.map((m) => [m, db.prepare(
    `SELECT COUNT(*) AS n FROM users
       WHERE ${LISTED[m]} AND (${METRIC_SQL[m]} > ? OR (${METRIC_SQL[m]} = ? AND nick < ?))`)]));

  const trophyCounts = db.prepare(
    `SELECT t.user_id, u.nick, t.kind, COUNT(*) AS n FROM trophies t JOIN users u ON u.id = t.user_id
       WHERE u.${ACTIVE} GROUP BY t.user_id, t.kind`);
  const trophyUsers = db.prepare(
    `SELECT id, nick, avatar, vip_level, vip_points, xp, COALESCE(elo, 1000) AS elo FROM users WHERE id = ?`);

  const readTrophies = (userId) => {
    const ranked = rankTrophyHolders(trophyCounts.all());
    const leaders = ranked.slice(0, LEADERBOARD_SIZE).map((h, i) => {
      const u = trophyUsers.get(h.userId);
      return Object.freeze({
        rank: i + 1, nick: u.nick, avatar: u.avatar, vip_level: u.vip_level, value: h.value,
        vip_points: u.vip_points, xp: u.xp, elo: Number(u.elo), trophy_points: h.value, best: h.best, trophies: h.trophies,
      });
    });
    const at = userId == null ? -1 : ranked.findIndex((h) => h.userId === userId);
    const me = at < 0 ? null : Object.freeze({ rank: at + 1, value: ranked[at].value });
    return { metric: 'trophies', leaders, me };
  };

  const meOf = (metric, userId) => {
    if (userId == null) return null;
    const row = mine[metric].get(userId);
    if (!row) return null;
    const value = Number(row.value);
    const { n } = ahead[metric].get(value, value, row.nick);
    return Object.freeze({ rank: Number(n) + 1, value });
  };

  return {
    /** `{ metric, leaders, me }`; `me` is `null` for anonymous, banned or deleted callers. */
    read(metric, userId = null) {
      if (metric === 'trophies') return readTrophies(userId);
      const leaders = top[metric].all().map((r, i) => Object.freeze({
        rank: i + 1,
        nick: r.nick,
        avatar: r.avatar,
        vip_level: r.vip_level,
        value: Number(r.value),
        vip_points: r.vip_points,
        xp: r.xp,
        elo: Number(r.elo),
        trophy_points: Number(r.trophy_points),
      }));
      return { metric, leaders, me: meOf(metric, userId) };
    },
  };
}
