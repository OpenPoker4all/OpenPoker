// Extra tournament chips only. The displayed multiplier is the credit, added to the chips already held.
export function flipBonusMultiplier(cards) {
  const ranks = cards.map(c => c.v).sort((a,b) => a-b);
  const straight = (ranks[1] === ranks[0]+1 && ranks[2] === ranks[1]+1)
    || (ranks[0] === 2 && ranks[1] === 3 && ranks[2] === 14);
  const flush = cards.every(c => c.s === cards[0].s);
  if (straight && flush) return 4;
  if (ranks[0] === ranks[2]) return 3;
  return straight || flush ? 2 : 0;
}

export function flipBonus(cards, purchasedStack) {
  return flipBonusMultiplier(cards) * purchasedStack;
}
