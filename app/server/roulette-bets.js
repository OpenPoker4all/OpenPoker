// SPDX-License-Identifier: AGPL-3.0-only
// Roulette bets: validation and what each bet returns, stake included. One spin settles every bet on the layout.

const REDS = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const MAX_ROULETTE_BETS = 49; // every number and every outside bet once

const BETS = Object.freeze({
  red: { pays: 2, wins: (n) => REDS.has(n) },
  black: { pays: 2, wins: (n) => n !== 0 && !REDS.has(n) },
  even: { pays: 2, wins: (n) => n !== 0 && n % 2 === 0 },
  odd: { pays: 2, wins: (n) => n % 2 === 1 },
  low: { pays: 2, wins: (n) => n >= 1 && n <= 18 },
  high: { pays: 2, wins: (n) => n >= 19 },
  dozen1: { pays: 3, wins: (n) => n >= 1 && n <= 12 },
  dozen2: { pays: 3, wins: (n) => n >= 13 && n <= 24 },
  dozen3: { pays: 3, wins: (n) => n >= 25 },
  column1: { pays: 3, wins: (n) => n !== 0 && n % 3 === 1 },
  column2: { pays: 3, wins: (n) => n !== 0 && n % 3 === 2 },
  column3: { pays: 3, wins: (n) => n !== 0 && n % 3 === 0 },
  number: { pays: 36, wins: (n, value) => n === value },
});

export const isRed = (n) => REDS.has(n);

function checkBet(kind, value) {
  if (!Object.hasOwn(BETS, kind)) return { error: 'Unknown bet type' };
  if (kind !== 'number') return { kind, value: null };
  const picked = value === null || value === '' ? NaN : Number(value);
  if (!Number.isInteger(picked) || picked < 0 || picked > 36) return { error: 'Pick a number from 0 to 36' };
  return { kind, value: picked };
}

/**
 * The bets of one spin: either the original single bet ({ bet, kind, value }) or a layout ({ bets: [...] }).
 * @returns {{ bets: { kind: string, value: number | null, amount: number }[], stake: number } | { error: string }}
 */
export function parseRouletteBets(body, { minBet, maxBet, singleStake }) {
  if (body.bets === undefined) {
    const bet = checkBet(String(body.kind || 'red'), body.value);
    return bet.error ? bet : { bets: [{ ...bet, amount: singleStake }], stake: singleStake };
  }
  if (!Array.isArray(body.bets) || !body.bets.length) return { error: 'Place at least one bet' };
  if (body.bets.length > MAX_ROULETTE_BETS) return { error: `Place at most ${MAX_ROULETTE_BETS} bets` };
  const bets = [];
  const seen = new Set();
  for (const entry of body.bets) {
    const bet = checkBet(String(entry?.kind || ''), entry?.value);
    if (bet.error) return bet;
    const amount = entry.amount;
    if (!Number.isSafeInteger(amount) || amount < minBet || amount > maxBet) return { error: 'Choose a valid stake for every bet' };
    const key = `${bet.kind}:${bet.value}`;
    if (seen.has(key)) return { error: 'Combine bets on the same spot' };
    seen.add(key);
    bets.push({ ...bet, amount });
  }
  const stake = bets.reduce((sum, b) => sum + b.amount, 0);
  return stake > maxBet ? { error: 'The total stake is above the table limit' } : { bets, stake };
}

/** What each bet returns (stake included) when `number` lands. */
export function settleRoulette(bets, number) {
  const results = bets.map((b) => ({ ...b, payout: BETS[b.kind].wins(number, b.value) ? b.amount * BETS[b.kind].pays : 0 }));
  return { results, payout: results.reduce((sum, r) => sum + r.payout, 0) };
}
