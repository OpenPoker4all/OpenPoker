// Locked Go awards are indexed by finishing place; use the field-wide survivor count.
export function goPayoutStatus(awards, playersLeft) {
  if (!Array.isArray(awards) || !Number.isInteger(playersLeft) || playersLeft < 2 || playersLeft > awards.length) return null;
  const nextPayout = awards[playersLeft - 1];
  if (!Number.isSafeInteger(nextPayout) || nextPayout < 0) return null;
  for (let place = playersLeft - 1; place >= 1; place--) {
    if (awards[place - 1] > nextPayout) return {nextPayout, nextPayoutJump: {place, amount: awards[place - 1]}};
  }
  return {nextPayout, nextPayoutJump: null};
}
