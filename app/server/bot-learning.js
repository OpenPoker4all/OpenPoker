// What the bots learn. estimateEquity() assumes opponents hold random cards, so it is too
// hopeful against somebody who bets. For each kind of spot the bots compare the win chance
// they estimated with how often they really won at showdown, and correct the next estimate
// by the difference. Only hands dealt to bots alone are counted: nothing about a person's
// play is stored. A spot is a game, a street and a number of opponents; no cards or names.

const MIN_SAMPLES = 200;
/** Doubt kept in every average, so a short lucky run moves the bots very little. */
const PRIOR_SAMPLES = 400;
/** Older hands fade once a spot has this many samples, because the other bots change too. */
const MAX_SAMPLES = 20_000;
const LOWEST = -0.2;
const HIGHEST = 0.1;

export const spotKey = ({ game, street, opponents }) => `${game}:${street}:${Math.min(3, Math.max(1, opponents))}`;

const isRow = (r) => typeof r?.spot === 'string' && [r.samples, r.expected, r.won].every((n) => Number.isFinite(n) && n >= 0);

function added(row, expected, won) {
  const keep = row.samples >= MAX_SAMPLES ? (MAX_SAMPLES - 1) / row.samples : 1;
  return { samples: row.samples * keep + 1, expected: row.expected * keep + expected, won: row.won * keep + won };
}

export function createBotLearning({ load = () => [], save = () => {} } = {}) {
  const spots = new Map(load().filter(isRow).map(({ spot, samples, expected, won }) => [spot, { samples, expected, won }]));
  const changed = new Set();
  return {
    /** Points (0..1) to add to an estimate in this spot; 0 until there is enough evidence. */
    correction(spot) {
      const row = spots.get(spot);
      if (!row || row.samples < MIN_SAMPLES) return 0;
      return Math.max(LOWEST, Math.min(HIGHEST, (row.won - row.expected) / (row.samples + PRIOR_SAMPLES)));
    },
    record(spot, expected, won) {
      if (![expected, won].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) return;
      spots.set(spot, added(spots.get(spot) || { samples: 0, expected: 0, won: 0 }, expected, won));
      changed.add(spot);
    },
    /** Write what changed since the last flush. A failed write keeps it for the next one. */
    flush() {
      if (!changed.size) return 0;
      const rows = [...changed].map((spot) => ({ spot, ...spots.get(spot) }));
      save(rows);
      changed.clear();
      return rows.length;
    },
    rows: () => [...spots].map(([spot, row]) => ({ spot, ...row })),
  };
}

/** The same learning kept in the server's database: at most a few dozen small rows. */
export function createStoredBotLearning(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS bot_learning (
    spot TEXT PRIMARY KEY, samples REAL NOT NULL, expected REAL NOT NULL, won REAL NOT NULL)`);
  const upsert = db.prepare(`INSERT INTO bot_learning(spot,samples,expected,won) VALUES(?,?,?,?)
    ON CONFLICT(spot) DO UPDATE SET samples=excluded.samples, expected=excluded.expected, won=excluded.won`);
  return createBotLearning({
    load: () => db.prepare('SELECT spot,samples,expected,won FROM bot_learning').all(),
    save: (rows) => { for (const r of rows) upsert.run(r.spot, r.samples, r.expected, r.won); },
  });
}

/**
 * Results to learn from when a hand ends: each bet a bot faced and stayed in for, if it then
 * reached showdown. Hands with side pots are left out, because "won" is not one number there.
 */
export function showdownLessons(calls, result, players) {
  if (result?.reason !== 'showdown' || !calls.length) return [];
  const shown = new Set((result.hands || []).map((h) => h.seat));
  const live = players.filter((p) => shown.has(p.seat));
  if (live.length < 2 || new Set(live.map((p) => p.totalBet)).size > 1) return [];
  const paid = live.reduce((sum, p) => sum + p.winAmount, 0);
  if (!(paid > 0)) return [];
  const wonBy = new Map(live.map((p) => [p.seat, p.winAmount / paid]));
  return calls.filter((c) => wonBy.has(c.seat)).map((c) => ({ spot: c.spot, expected: c.expected, won: wonBy.get(c.seat) }));
}
