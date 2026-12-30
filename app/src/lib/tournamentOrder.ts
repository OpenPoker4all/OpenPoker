// SPDX-License-Identifier: AGPL-3.0-only
type Listed = { status?: string; start_at?: string | null };

const RANK: Record<string, number> = { running: 0, late_reg: 0, registering: 1, scheduled: 1 };
const rank = (event: Listed) => RANK[event.status ?? ''] ?? 2;
const startOf = (event: Listed) => Date.parse(event.start_at ?? '') || 0;

/** The order an operator needs: running events, then the next to start, then the latest past ones. */
export function inAdminOrder<T extends Listed>(events: readonly T[]): T[] {
  return events
    .map((event) => ({ event, rank: rank(event), start: startOf(event) }))
    .sort((a, b) => a.rank - b.rank || (a.rank === 1 ? a.start - b.start : b.start - a.start))
    .map(({ event }) => event);
}
