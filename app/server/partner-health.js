// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How a club or a creator is doing, from what the console already knows about them.
 *
 * The level is the worst warning, so there is always a reason to read beside it:
 * stopped (cannot work now), risk (will stop or loses sales within days), watch (something waits), good.
 */
const DAY_MS = 86_400_000;
export const WARN_DAYS = 7;
const LEVELS = ['good', 'watch', 'risk', 'stopped'];

const healthOf = (candidates) => {
  const warnings = candidates.filter(Boolean);
  const worst = Math.max(0, ...warnings.map(({ level }) => LEVELS.indexOf(level)));
  return { level: LEVELS[worst], warnings };
};
const when = (isTrue, warning) => (isTrue ? warning : null);
const endsSoon = (membership, now) => membership.active && Date.parse(membership.expiresAt) - now <= WARN_DAYS * DAY_MS;

export function organizerHealth(club, now) {
  const { membership, counts, billing, isCovered } = club;
  const isPaying = membership.active && !isCovered;
  const isShort = membership.autoRenew && billing.balanceCents < Number(membership.autoRenewPriceCents ?? 0);
  const chips = counts.openBuybacks + counts.openFunding + counts.openSessionCredits;
  return healthOf([
    when(club.banned, { code: 'banned', level: 'stopped' }),
    when(!membership.active && !isCovered, { code: 'membership_ended', level: 'stopped', at: membership.expiresAt }),
    when(isPaying && !membership.autoRenew && endsSoon(membership, now), { code: 'membership_ending', level: 'risk', at: membership.expiresAt }),
    when(isPaying && isShort, { code: 'renewal_unpaid', level: endsSoon(membership, now) ? 'risk' : 'watch', at: membership.expiresAt }),
    when(counts.pending > 0, { code: 'members_waiting', level: 'watch', count: counts.pending }),
    when(chips > 0, { code: 'chips_waiting', level: 'watch', count: chips }),
    when(['error', 'denied', 'expired'].includes(club.nervixPay?.status), { code: 'payments_broken', level: 'watch' }),
    when(counts.privateTables + counts.privateTournaments === 0 && !club.sundayCrown?.enabled, { code: 'nothing_to_play', level: 'watch' }),
  ]);
}

export function creatorHealth(creator, now) {
  const { membership, counts, diagnostics, isCovered } = creator;
  const isSelling = counts.offers > 0;
  return healthOf([
    when(creator.banned, { code: 'banned', level: 'stopped' }),
    when(!membership.active && !isCovered, { code: 'membership_ended', level: 'stopped', at: membership.expiresAt }),
    when(!isCovered && endsSoon(membership, now), { code: 'membership_ending', level: 'risk', at: membership.expiresAt }),
    when(isSelling && (membership.active || isCovered) && !diagnostics.checkoutReady, { code: 'checkout_blocked', level: 'risk' }),
    when(counts.pendingSubmissions > 0, { code: 'plugins_waiting', level: 'watch', count: counts.pendingSubmissions }),
    when(counts.reviewOrders > 0, { code: 'orders_waiting', level: 'watch', count: counts.reviewOrders }),
  ]);
}

/** Rows `{ at, in, out }` in cents, added up per UTC month, newest month first. */
export function moneyByMonth(rows) {
  const months = new Map();
  for (const row of rows) {
    const month = String(row.at).slice(0, 7);
    const sum = months.get(month) ?? { in: 0, out: 0 };
    months.set(month, { in: sum.in + Number(row.in), out: sum.out + Number(row.out) });
  }
  return [...months].sort(([a], [b]) => b.localeCompare(a)).map(([month, sum]) => ({ month, ...sum }));
}

/** Every version a creator sent in, by plugin. A plugin's code ships with the site, so the running one is the registered one. */
export function versionsByPlugin(submissions, registered) {
  const ids = [...new Set(submissions.map((row) => row.plugin_id))];
  return ids.map((id) => {
    const running = registered.find((plugin) => plugin.id === id);
    const versions = submissions.filter((row) => row.plugin_id === id).map((row) => ({
      prNumber: row.pr_number, commit: String(row.head_sha).slice(0, 8), status: row.status, reason: row.reason, sentAt: row.created_at,
      isRunning: row.status === 'published' && row.pr_number === running?.prNumber,
    }));
    return { id, runs: running?.version ?? null, versions };
  });
}
