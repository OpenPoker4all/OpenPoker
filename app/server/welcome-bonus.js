// SPDX-License-Identifier: AGPL-3.0-only
const FIRST_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The Welcome Bonus daily gift belongs to an account's first seven days. `createdAt` is SQLite UTC. */
export function dailyGiftOpen(createdAt, now = Date.now()) {
  const created = Date.parse(`${String(createdAt ?? '').replace(' ', 'T')}Z`);
  return Number.isFinite(created) && now - created < FIRST_WEEK_MS;
}
