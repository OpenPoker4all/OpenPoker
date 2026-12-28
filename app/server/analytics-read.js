// SPDX-License-Identifier: AGPL-3.0-only
/**
 * GET /api/admin/analytics?days=30   who came, who played and who came back.
 *
 * The period before ends at the same time of day as now, so a morning is not compared with whole days.
 * Only people are counted: not bots, guests, staff or administrators. Days are UTC days. It reads on its
 * own thread, and an answer is kept for a minute so an open page costs nothing.
 */
import { readAside } from './database-files.js';
import { handRowBefore, sqlTime } from './hand-rows.js';

const DAY_MS = 86_400_000;
const KEPT_MS = 60_000;
export const RANGES = Object.freeze([7, 30, 90]);
const COHORT_WEEKS = 8;
const GUEST = `guest_${'[0-9a-f]'.repeat(8)}-${'[0-9a-f]'.repeat(3)}`;
const PERSON = `u.deleted_at IS NULL AND u.is_admin = 0 AND u.staff_role IS NULL AND instr(u.password, ':') > 0 AND u.login NOT GLOB '${GUEST}'`;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const mondayOf = (ms) => { const day = Math.floor(ms / DAY_MS); return (day - ((day + 3) % 7)) * DAY_MS; }; // 1 January 1970 was a Thursday.
const numbers = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Number(value ?? 0)]));

/** The report, or null while older hands it needs are still being indexed after an update. */
export function readAnalytics(db, { days, now }) {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const firstDay = today - (days - 1) * DAY_MS;
  const firstWeek = mondayOf(now) - (COHORT_WEEKS - 1) * 7 * DAY_MS;
  const cutoff = sqlTime(now - days * DAY_MS); // Until when the period before counts.
  const from = dayOf(Math.min(firstDay - days * DAY_MS, firstWeek));
  const before = handRowBefore(db, Date.parse(from));
  if (Number(db.prepare('SELECT next_row FROM hand_players_progress WHERE id = 1').get()?.next_row ?? 0) > before) return null;
  // One row per person and day; everything below is counted from it.
  const played = db.prepare(`SELECT p.user_id AS id, substr(h.created_at, 1, 10) AS day, COUNT(*) AS hands, SUM(h.created_at <= ?) AS early
    FROM users u CROSS JOIN hand_players p ON p.user_id = u.id AND p.hand_row > ? CROSS JOIN hands h ON h.id = p.hand_row
    WHERE ${PERSON} AND h.created_at >= ? GROUP BY p.user_id, day`).all(cutoff, before, from);
  const joined = db.prepare(`SELECT u.id, substr(u.created_at, 1, 10) AS day, u.created_at <= ? AS early FROM users u WHERE ${PERSON} AND u.created_at >= ?`).all(cutoff, from);

  const series = Array.from({ length: days }, (_, index) => ({ day: dayOf(firstDay + index * DAY_MS), joined: 0, players: 0, hands: 0 }));
  const place = new Map(series.map((item, index) => [item.day, index]));
  for (const row of joined) if (place.has(row.day)) series[place.get(row.day)].joined += 1;
  for (const row of played) if (place.has(row.day)) { const item = series[place.get(row.day)]; item.players += 1; item.hands += Number(row.hands); }

  const totals = (start, isIn, handsOf) => {
    const rows = played.filter((row) => row.day >= dayOf(start) && isIn(row));
    return { joined: joined.filter((row) => row.day >= dayOf(start) && isIn(row)).length, players: new Set(rows.map(({ id }) => id)).size, hands: rows.reduce((sum, row) => sum + Number(handsOf(row)), 0) };
  };
  const daysPlayed = new Map();
  for (const { id, day } of played) daysPlayed.set(id, [...(daysPlayed.get(id) ?? []), Date.parse(day)]);
  const cohorts = Array.from({ length: COHORT_WEEKS }, (_, index) => {
    const start = firstWeek + index * 7 * DAY_MS;
    const people = joined.filter(({ day }) => day >= dayOf(start) && day < dayOf(start + 7 * DAY_MS));
    /** How many played in week `week` after the day they joined; null while someone's week is not over. */
    const back = (week) => (now < start + (6 + (week + 1) * 7) * DAY_MS ? null
      : people.filter(({ id, day }) => (daysPlayed.get(id) ?? []).some((at) => { const age = at - Date.parse(day); return age >= week * 7 * DAY_MS && age < (week + 1) * 7 * DAY_MS; })).length);
    return { week: dayOf(start), joined: people.length, first: back(0), second: back(1), fourth: back(3) };
  });
  const since = `${dayOf(firstDay)}T00:00:00.000Z`;
  const buyers = 'JOIN users u ON u.id = x.user_id AND u.is_admin = 0 AND u.staff_role IS NULL';
  const shop = numbers(db.prepare(`SELECT
    (SELECT COUNT(*) FROM product_events WHERE name = 'guest_joined' AND is_bot = 0 AND created_at >= $since) AS guests,
    (SELECT COUNT(*) FROM (SELECT buyer_user_id AS user_id FROM marketplace_orders WHERE created_at >= $since) x ${buyers}) AS checkouts,
    (SELECT COUNT(*) FROM (SELECT o.buyer_user_id AS user_id FROM marketplace_payments p JOIN marketplace_orders o ON o.id = p.order_id
      WHERE o.status = 'paid' AND p.recorded_at >= $since) x ${buyers}) AS purchases,
    (SELECT COUNT(*) FROM organizer_billing_ledger x ${buyers} WHERE x.kind = 'membership' AND x.amount_cents < 0 AND x.created_at >= $since
      AND EXISTS (SELECT 1 FROM organizer_billing_ledger e WHERE e.user_id = x.user_id AND e.kind = 'membership' AND e.id < x.id
        AND json_extract(e.metadata, '$.role') = json_extract(x.metadata, '$.role'))) AS renewals`).get({ $since: since }));
  return {
    days, series, now: totals(firstDay, () => true, ({ hands }) => hands), before: totals(firstDay - days * DAY_MS, ({ early }) => Number(early) > 0, ({ early }) => early), cohorts,
    ...shop,
  };
}

export function createAnalyticsRoute({ db, json, requireAdmin, now = Date.now }) {
  const kept = new Map(); // days -> { at, answer }
  return async function handle(req, res, url) {
    if (url.pathname !== '/api/admin/analytics') return false;
    if (!requireAdmin(req, res)) return true;
    if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return true; }
    const asked = Number(url.searchParams.get('days') ?? 30);
    if (!RANGES.includes(asked)) { json(res, 400, { error: `Choose ${RANGES.join(', ')} days` }); return true; }
    // The minute starts when the answer is ready, so a slow read is never started twice.
    if (now() - (kept.get(asked)?.at ?? -Infinity) >= KEPT_MS) kept.set(asked, { at: Infinity, answer: Promise.resolve(readAside(db, 'analytics', { days: asked, now: now() }, readAnalytics)) });
    const entry = kept.get(asked);
    try {
      const answer = await entry.answer;
      if (!answer) { kept.delete(asked); json(res, 503, { error: 'The history of older hands is still being prepared. Try again in a few minutes.' }); return true; }
      if (entry.at === Infinity) kept.set(asked, { ...entry, at: now() });
      json(res, 200, answer);
    }
    catch (error) { kept.delete(asked); throw error; }
    return true;
  };
}
