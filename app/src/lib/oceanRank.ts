// The OpenPlayers Ocean ladder, Rookie to Shark, ranked by Water Points: GGPoker's Tide Points with Play Money
// (100 points per 1 Play Money of rake paid, so Shark's 10,000,000 points is 100,000 Play Money of rake).

/**
 * `metal` is the badge rim colour (card glow); `gems` the GEM multiplier; `cashback` the approximate %
 * of rake returned as GEMs at store prices. Same values as server/ocean-tiers.js (GGPoker Ocean Rewards).
 */
export type OceanTier = {
  readonly name: string; readonly min: number; readonly rank: number; readonly metal: string;
  readonly gems: number; readonly cashback: number;
};

export const OCEAN_TIERS: readonly OceanTier[] = Object.freeze([
  { name: 'Rookie', min: 0, rank: 0, metal: '#c08a54', gems: 1.5, cashback: 16 },
  { name: 'Shrimp', min: 10_000, rank: 1, metal: '#e0875e', gems: 2, cashback: 25 },
  { name: 'Crab', min: 50_000, rank: 2, metal: '#c9d0d8', gems: 2.5, cashback: 30 },
  { name: 'Turtle', min: 200_000, rank: 3, metal: '#3fb67f', gems: 3, cashback: 40 },
  { name: 'Octopus', min: 750_000, rank: 4, metal: '#e6b54e', gems: 3.5, cashback: 50 },
  { name: 'Dolphin', min: 2_000_000, rank: 5, metal: '#4f93ec', gems: 4, cashback: 60 },
  { name: 'Whale', min: 5_000_000, rank: 6, metal: '#f2c45c', gems: 4.5, cashback: 70 },
  { name: 'Shark', min: 10_000_000, rank: 7, metal: '#ff5a6a', gems: 5, cashback: 80 },
].map((t) => Object.freeze(t)));

export type OceanRank = {
  readonly played: number;
  readonly tier: OceanTier;
  readonly next: OceanTier | null;
  /** Progress from this rank to the next, 0–100 (100 at Shark). */
  readonly pct: number;
  /** Water Points still needed for the next rank (0 at Shark). */
  readonly left: number;
};

/** Where a player stands on the ladder for their Water Points. */
export function oceanRank(played: number | null | undefined): OceanRank {
  const total = Number.isFinite(played) && (played as number) > 0 ? Math.floor(played as number) : 0;
  const idx = OCEAN_TIERS.reduce((acc, t, i) => (total >= t.min ? i : acc), 0);
  const tier = OCEAN_TIERS[idx];
  const next = OCEAN_TIERS[idx + 1] ?? null;
  if (!next) return { played: total, tier, next: null, pct: 100, left: 0 };
  const pct = Math.min(100, Math.floor(((total - tier.min) / (next.min - tier.min)) * 100));
  return { played: total, tier, next, pct, left: next.min - total };
}

/** The OpenPlayers badge for a rank (original art, docs/original-ocean-art.md). */
export function rankArt(tier: OceanTier): string {
  // Keep the existing starter artwork asset while the user-facing rank is Rookie.
  const assetName = tier.rank === 0 ? 'fish' : tier.name.toLowerCase();
  return `/assets/ocean/dangg-rank-${assetName}.webp`;
}

/** OpenPlayers Rewards hero banner. */
export const REWARDS_BANNER = '/assets/ocean/dangg-rewards-banner.webp';

/** Water Points earned per 1 Play Money of rake paid (GGPoker: 100 Tide Points per $1). */
export const POINTS_PER_PLAY_MONEY = 100;

export type RankConditions = {
  /** reached: a rank below the player's; current: the player's rank; ahead: still to reach; unknown: no player. */
  readonly status: 'reached' | 'current' | 'ahead' | 'unknown';
  readonly points: number;
  readonly rakePlayMoney: number;
  readonly toGo: number;
  /** Progress toward this rank from zero, 0-100. */
  readonly pct: number;
};

/** What it takes to reach `tier`, and where a player with `points` stands against it. */
export function rankConditions(tier: OceanTier, points: number | null | undefined): RankConditions {
  const base = { points: tier.min, rakePlayMoney: tier.min / POINTS_PER_PLAY_MONEY };
  if (!Number.isFinite(points)) return { ...base, status: 'unknown', toGo: tier.min, pct: 0 };
  const mine = oceanRank(points).tier.rank;
  const have = Math.max(0, Math.floor(points as number));
  const status = tier.rank < mine ? 'reached' : tier.rank === mine ? 'current' : 'ahead';
  const toGo = Math.max(0, tier.min - have);
  const pct = tier.min === 0 ? 100 : Math.min(100, Math.floor((have / tier.min) * 100));
  return { ...base, status, toGo, pct };
}

/** Short Play Money amount for tier tables: 10K, 2.0M. */
export function shortAmount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}
