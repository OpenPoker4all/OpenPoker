/**
 * The re-entry offer for a player who just busted, or null when there is none: the event must
 * allow re-entry (reentryMax -1 = unlimited, 0 = freezeout), late registration must still be open,
 * the player must have entries left, and the finish must be unpaid.
 */
export function reentryOffer({ reentryMax, lateRegOpen, entriesUsed, buyin, fee, payout }) {
  const max = Number(reentryMax) || 0;
  const used = Math.max(1, Number(entriesUsed) || 1);
  if (max === 0 || !lateRegOpen || Number(payout) > 0) return null;
  const maxEntries = max < 0 ? null : max + 1;
  if (maxEntries != null && used >= maxEntries) return null;
  return { entry: used + 1, maxEntries, buyin: Number(buyin) || 0, fee: Number(fee) || 0 };
}

/** A player who already entered a private re-entry event re-enters without the invite again. */
export function reentryInviteWaived({ enteredBefore, reentryMax }) {
  return !!enteredBefore && (Number(reentryMax) || 0) !== 0;
}
