// Progressive knockout (PKO) arithmetic.  All values are play-money chips and
// deliberately stay integers; callers are responsible for persisting the
// resulting player bounty after the payout hook succeeds.
export function integerBounty(value, fallback = 0) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
}

export function progressivePayout(amount, count) {
  const bounty = integerBounty(amount);
  const winners = Math.max(1, Math.floor(Number(count) || 1));
  const cash = Math.floor(bounty / 2);
  const carry = bounty - cash;
  const split = (total) => {
    const each = Math.floor(total / winners);
    const remainder = total - each * winners;
    return Array.from({ length: winners }, (_, i) => each + (i < remainder ? 1 : 0));
  };
  return { amount: bounty, cashAmount: cash, carryAmount: carry, cashShares: split(cash), bountyAdds: split(carry) };
}
