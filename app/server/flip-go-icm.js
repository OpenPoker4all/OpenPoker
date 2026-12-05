// Only remaining finalists and remaining place prizes participate in a deal.
export function quoteGoDeal(players, prizes) {
  const n = players.length;
  if (n < 2 || n > 9 || n !== prizes.length ||
      new Set(players.map(p => p.id)).size !== n ||
      players.some(p => !Number.isSafeInteger(p.stack) || p.stack <= 0) ||
      prizes.some((v,i) => !Number.isSafeInteger(v) || v < 0 || (i && v > prizes[i-1])))
    throw new Error('Invalid Go deal field or prizes');
  const full = (1 << n) - 1, stacks = players.map(p => BigInt(p.stack));
  const totals = Array(full + 1).fill(0n), counts = Array(full + 1).fill(0);
  // Every path visits each surviving subset at most once. Their product is
  // a common denominator; no floating-point rounding enters the ICM quote.
  let denominator = 1n;
  for (let mask = 1; mask <= full; mask++) {
    const bit = mask & -mask, rest = mask ^ bit;
    totals[mask] = totals[rest] + stacks[Math.log2(bit)];
    counts[mask] = counts[rest] + 1;
    denominator *= totals[mask];
  }
  const weights = Array(full + 1).fill(0n), amounts = Array(n).fill(0n);
  weights[full] = denominator;
  for (let mask = full; mask; mask--) {
    const unit = weights[mask] / totals[mask], prize = BigInt(prizes[n-counts[mask]]);
    for (let i = 0; i < n; i++) if (mask & (1 << i)) {
      const probability = unit * stacks[i];
      amounts[i] += probability * prize;
      weights[mask ^ (1 << i)] += probability;
    }
  }
  const shares = amounts.map(a => a / denominator);
  const extra = prizes.reduce((a,b) => a+BigInt(b),0n) - shares.reduce((a,b) => a+b,0n);
  const priority = players.map((_,i) => i).sort((i,j) => {
    const delta = amounts[j]%denominator - amounts[i]%denominator;
    return delta > 0n ? 1 : delta < 0n ? -1 : i-j;
  });
  for (const i of priority.slice(0,Number(extra))) shares[i]++;
  return players.map(({id},i) => ({id,amount:Number(shares[i])}));
}
