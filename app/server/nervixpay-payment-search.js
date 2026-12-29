// SPDX-License-Identifier: AGPL-3.0-only
// Finds the payments of open requests. NervixPay lists only a merchant's newest payments, so when that list is
// full, an older payment that was never seen has to be asked for by the reference of its request.
const LISTED = 100; // The most payments one answer holds.
// NervixPay answers 120 reads a minute for a merchant, who may use it for Cash Chips, club entry and the Marketplace.
export const LOOKUPS_PER_RUN = 15;
export const RUN_MS = 30 * 1000; // How often each check runs.

export const RECENT_PAYMENTS_PATH = `/payments?limit=${LISTED}`;
export const paymentsForPath = (reference) => `${RECENT_PAYMENTS_PATH}&customerReference=${encodeURIComponent(reference)}`;

/** The merchant's newest payments, and those of these references that the list may have pushed out. */
export async function findPayments(provider, references, now = Date.now) {
  const recent = await provider.recentPayments();
  if (recent.length < LISTED || !references.length) return recent;
  const turns = Math.ceil(references.length / LOOKUPS_PER_RUN);
  const first = (Math.floor(now() / RUN_MS) % turns) * LOOKUPS_PER_RUN;
  const older = await Promise.all(references.slice(first, first + LOOKUPS_PER_RUN).map((reference) =>
    provider.paymentsFor(reference).catch(() => { console.warn('A payment lookup was not answered; it is asked again later'); return []; })));
  const listed = new Set(recent.map((payment) => payment?.id));
  const unlisted = new Map(older.flat().filter((payment) => payment && !listed.has(payment.id)).map((payment) => [payment.id, payment]));
  return [...recent, ...unlisted.values()];
}
