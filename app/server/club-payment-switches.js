// SPDX-License-Identifier: AGPL-3.0-only
// Clubs are free to join by default: no paid entry, no paid verified membership and no new Diamonds.
// An operator who is allowed to take these payments can set GGPOKER_PAID_CLUB_ENTRY=on or GGPOKER_DIAMONDS=on.
// Payments and requests made before a switch went off are still settled, refunded, declined or withdrawn.
function setting(name, env) {
  const value = env[name] || 'off';
  if (!['off', 'on'].includes(value)) throw new Error(`${name} must be off or on`);
  return value === 'on';
}
export const paidClubEntrySwitch = (env = process.env) => setting('GGPOKER_PAID_CLUB_ENTRY', env);
export const diamondSwitch = (env = process.env) => setting('GGPOKER_DIAMONDS', env);

export function refusePaidClubEntry() {
  throw Object.assign(new Error('Clubs are free to join here. No payment can be taken.'), { status: 409, code: 'paid_club_entry_off' });
}
