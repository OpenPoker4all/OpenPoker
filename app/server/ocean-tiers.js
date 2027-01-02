// OpenPlayers Ocean Rewards: GGPoker's Ocean Rewards with Play Money (as shown in the GGPoker app, 2026).
// Water Points (GGPoker's TP) and GEMs: 100 each per 1 Play Money of rake, i.e. 1 per cent.
// Kept identical to src/lib/oceanRank.ts by server/ocean-gems.test.js (the runtime image ships server/ only).

const freeze = (rows) => Object.freeze(rows.map((r) => Object.freeze(r)));

/** name, Water Points needed, GEM multiplier, approximate cashback % (the GEMs' store value). */
export const OCEAN_LADDER = freeze([
  { name: 'Rookie', min: 0, gems: 1.5, cashback: 16 },
  { name: 'Shrimp', min: 10_000, gems: 2, cashback: 25 },
  { name: 'Crab', min: 50_000, gems: 2.5, cashback: 30 },
  { name: 'Turtle', min: 200_000, gems: 3, cashback: 40 },
  { name: 'Octopus', min: 750_000, gems: 3.5, cashback: 50 },
  { name: 'Dolphin', min: 2_000_000, gems: 4, cashback: 60 },
  { name: 'Whale', min: 5_000_000, gems: 4.5, cashback: 70 },
  { name: 'Shark', min: 10_000_000, gems: 5, cashback: 80 },
]);

/** The rank a player with `points` Water Points holds. */
export function oceanTierFor(points) {
  const total = Number.isFinite(Number(points)) ? Number(points) : 0;
  return OCEAN_LADDER.reduce((acc, t) => (total >= t.min ? t : acc), OCEAN_LADDER[0]);
}

/** GEM Store: Play Money vouchers at GGPoker's GEM prices. `amount` is in balance cents. */
const VOUCHERS = [
  [5, 5_000], [10, 9_500], [25, 23_000], [50, 45_500], [100, 90_000], [250, 220_000], [500, 420_000],
  [1_000, 800_000], [2_500, 1_950_000], [5_000, 3_800_000], [10_000, 7_500_000], [25_000, 18_000_000],
  [50_000, 33_000_000], [100_000, 62_000_000],
];
export const GEM_VOUCHERS = freeze(VOUCHERS.map(([playMoney, cost]) => ({
  id: `pm${playMoney}`,
  name: `${playMoney.toLocaleString('en-US')} Play Money`,
  desc: 'Added to your Play Money',
  kind: 'USD',
  playMoney,
  amount: playMoney * 100,
  cost,
})));
