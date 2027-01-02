// Clean-room GGPoker / PlayGG tournament rules engine (pure & immutable).
//
// Covers the full tournament specification in research/ggpoker-tournament-rules.md:
//   G1  12–15% field payout bands & multi-seat satellites
//   G2  House fee excluded from prize pool; PKO / Mystery / Ocean KO buy-in splits
//   G4/G5 ITM-gated late registration close & finalized payout locking
//   G8  Progressive KO & Ocean KO weighted multiplier knockouts
//   G9  Funded Mystery Bounty fixed envelope pools (ITM / Final Phase gated)
//   G11/G12/G26 Named blind structures (Regular, Turbo, Hyper, Slow, AoF Step) + BB ante
//   G13 Scheduled & synchronized (:55) hourly tournament breaks
//   G19 GGPoker cancellation refund schedule (before start, pre-ITM 50/50, ITM next-prize+chips)
//   G20 Generalized Malmuth–Harville ICM deal / chop state machine for all MTT final tables
//   G22 Featured Final Table (40–100 BB rollback, stack-order seat pick, M-based chess clock)
//   G24/G25/G28 Unregister cutoff & locked satellite entries, Early-Bird & Bubble Protection, 4-table cap
//   + Phased Day 1 flights, Shootout rounds, N-Stack reserves, Time-Limited Survival

import { randomInt } from 'node:crypto';

/** A uniform draw in [0, 1) from the operating system's random source, for bounty draws. */
const secureRandom = () => randomInt(0x1_0000_0000) / 0x1_0000_0000;
export const MAX_CONCURRENT_TOURNAMENT_TABLES = 4;

/**
 * Whether a field can start: enough players who will actually be seated, unless bots may fill
 * the table. `notSeated` are entrants the start will refund instead of seating (already at the
 * four-table limit). Counting them started an event with one player at a table that never deals.
 */
export function fieldCanStart({ registrants = 0, notSeated = 0, minimum = 2, botsMayFill = false } = {}) {
  return Math.max(0, registrants - notSeated) >= minimum || botsMayFill;
}
/**
 * Fewest entries an event needs to start: two, or for an organizer's satellite as many as it
 * takes for the entries to fund one seat (GG does not hand out a seat the pool cannot pay for).
 * House satellites keep two: their guarantees and bots fund the seat.
 */
export function minimumField(t) {
  const usual = 2;
  const buyin = Number(t?.buyin) || 0;
  const seat = Number(t?.target_buyin) || 0;
  if (t?.mode !== 'SATELLITE' || t?.owner_id == null || buyin <= 0 || seat <= 0) return usual;
  return Math.max(usual, Math.ceil(seat / buyin));
}
export const DEFAULT_UNREG_CUTOFF_MIN = 2;
export const FFT_MIN_AVG_BB = 40;
export const FFT_MAX_AVG_BB = 100;
export const FFT_SEAT_PICK_SECONDS = 10;
export const FFT_CHESS_MIN_MS = 60_000;
export const FFT_CHESS_MAX_MS = 15 * 60_000;
export const FFT_PREFLOP_CAP_MS = 30_000;
export const FFT_EXHAUSTED_ACTION_MS = 5_000;

const BASIS_POINTS = 10_000;
const MINUTE_MS = 60_000;

/* ----------------------------- G1: Payout bands ----------------------------- */

/**
 * GGPoker-style field-size payout curves (~12–15% of field paid, steep top-heavy
 * ladder, min-cash ~1.5–2× buy-in). Shares are in basis points summing to 10000.
 */
export const GG_PAYOUT_BANDS = Object.freeze([
  Object.freeze({ minEntrants: 2, maxEntrants: 3, sharesBp: Object.freeze([10000]) }),
  Object.freeze({ minEntrants: 4, maxEntrants: 7, sharesBp: Object.freeze([6500, 3500]) }),
  Object.freeze({ minEntrants: 8, maxEntrants: 15, sharesBp: Object.freeze([5000, 3000, 2000]) }),
  Object.freeze({ minEntrants: 16, maxEntrants: 24, sharesBp: Object.freeze([4200, 2600, 1800, 1400]) }),
  Object.freeze({ minEntrants: 25, maxEntrants: 35, sharesBp: Object.freeze([3600, 2300, 1600, 1150, 800, 550]) }),
  Object.freeze({ minEntrants: 36, maxEntrants: 54, sharesBp: Object.freeze([3100, 2050, 1450, 1050, 760, 570, 440, 330, 250]) }),
  Object.freeze({ minEntrants: 55, maxEntrants: 89, sharesBp: Object.freeze([2750, 1850, 1300, 950, 700, 530, 410, 320, 260, 215, 190, 175, 175, 175]) }),
  Object.freeze({ minEntrants: 90, maxEntrants: 149, sharesBp: Object.freeze([2440, 1650, 1180, 870, 650, 490, 380, 300, 240, 195, 165, 150, 140, 130, 125, 120, 115, 110, 110, 110, 110, 110, 110]) }),
]);

/**
 * Dynamically generate a monotonic harmonic payout ladder paying ~14% of large fields
 * (150+ entrants), with 1st at ~19–22% and min-cash ~1.5x buy-in.
 */
function generateLargeFieldSharesBp(entrants) {
  const paid = Math.max(24, Math.min(2000, Math.round(entrants * 0.14)));
  // Power-law weights w_i = (i + 1)^(-0.88) produce ~19–22% for 1st and smooth monotonic tail.
  const weights = Array.from({ length: paid }, (_, i) => Math.pow(i + 1, -0.88));
  const totalW = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => Math.max(1, Math.floor((w / totalW) * BASIS_POINTS)));
  // Enforce monotonic non-increasing and exact sum of 10000.
  for (let i = raw.length - 2; i >= 0; i -= 1) {
    if (raw[i] < raw[i + 1]) raw[i] = raw[i + 1];
  }
  const sum = raw.reduce((a, b) => a + b, 0);
  raw[0] += BASIS_POINTS - sum;
  return raw;
}

export function ggPayoutSharesBp(entrants) {
  const field = Math.max(0, Math.floor(Number(entrants) || 0));
  if (field < 2) return [BASIS_POINTS];
  const band = GG_PAYOUT_BANDS.find((b) => field >= b.minEntrants && field <= b.maxEntrants);
  if (band) return [...band.sharesBp];
  return generateLargeFieldSharesBp(field);
}

export function ggPaidPlaces(entrants, { mode = 'STANDARD', prizePool, targetBuyin = 0, satelliteSeats = 0 } = {}) {
  if (mode === 'SATELLITE') {
    if (satelliteSeats > 0) return satelliteSeats;
    if (targetBuyin > 0 && prizePool > 0) return Math.max(1, Math.floor(prizePool / targetBuyin));
    return 1;
  }
  return prizePool == null ? ggPayoutSharesBp(entrants).length : ggPayoutTable(entrants, prizePool).length;
}

/**
 * GGPoker-style payout table.
 * For satellites with `targetBuyin > 0`, awards `floor(pool / targetBuyin)` seats
 * plus any leftover chips to the next place (`seats + 1`).
 */
export function ggPayoutTable(
  entrants,
  prizePool,
  { mode = 'STANDARD', ticket = '', targetBuyin = 0, satelliteSeats = 0, includeUnpaid = false } = {},
) {
  const pool = Math.max(0, Math.floor(Number(prizePool) || 0));
  if (mode === 'SATELLITE') {
    const tCost = Math.max(0, Math.floor(Number(targetBuyin) || 0));
    const seats = satelliteSeats > 0
      ? Math.floor(satelliteSeats)
      : (tCost > 0 && pool >= tCost ? Math.floor(pool / tCost) : 1);
    const label = ticket || 'Satellite seat';
    const rows = Array.from({ length: Math.max(1, seats) }, (_, i) => ({
      place: i + 1,
      amount: 0,
      ticket: label,
    }));
    const remainder = tCost > 0 ? Math.max(0, pool - seats * tCost) : 0;
    if (remainder > 0) {
      rows.push({ place: rows.length + 1, amount: remainder });
    }
    return rows;
  }
  const shares = ggPayoutSharesBp(entrants);
  const amounts = shares.map(bp => Number(BigInt(pool) * BigInt(bp) / BigInt(BASIS_POINTS)));
  const remainder = pool - amounts.reduce((a, b) => a + b, 0);
  return amounts.map((amount, index) => ({
    place: index + 1,
    amount: index === 0 ? amount + remainder : amount,
  })).filter(row => includeUnpaid || row.amount > 0);
}

/* --------------------- G2: Fee exclusion & buy-in splits -------------------- */

/**
 * Split a tournament entry into { prizeShare, bountyShare, fee, totalCost }.
 * Fee is NEVER included in the prize pool (G2).
 */
export function ggBuyinSplit(t = {}) {
  const buyin = Math.max(0, Math.floor(Number(t.buyin) || 0));
  const fee = Math.max(0, Math.floor(Number(t.fee) || 0));
  const mode = String(t.mode || 'STANDARD').toUpperCase();
  const explicitBounty = Math.max(0, Math.floor(Number(t.bounty) || 0));

  if (mode === 'BOUNTY' || mode === 'MYSTERY') {
    // If bounty is configured and smaller than buyin, buyin already contains prize + bounty (like Short Deck PKO 994 = 494 + 500).
    // If bounty >= buyin or bounty === 0 with buyin > 0, split 50/50 cleanly.
    const bountyShare = explicitBounty > 0 && explicitBounty < buyin
      ? explicitBounty
      : Math.floor(buyin / 2);
    const prizeShare = Math.max(0, buyin - bountyShare);
    return { prizeShare, bountyShare, fee, totalCost: buyin + fee };
  }
  return { prizeShare: buyin, bountyShare: 0, fee, totalCost: buyin + fee };
}

/**
 * GGPoker prize pool calculation (G2/G3):
 * - Excludes house fee
 * - Uses verified entry count (including re-entries, rebuys, add-ons)
 * - Guarantee acts as floor unless `dropGuarantee` (early ITM close or pre-ITM cancel)
 */
export function ggPrizePool(
  t = {},
  {
    entries = null,
    rebuyChipsAdded = 0,
    addonPoolAdded = 0,
    dropGuarantee = false,
  } = {},
) {
  const count = entries != null ? Math.max(0, Math.floor(Number(entries) || 0)) : Math.max(0, Math.floor(Number(t.entrants) || 0));
  const split = ggBuyinSplit(t);
  const collectedMain = count * split.prizeShare
    + Math.max(0, Math.floor(Number(t.extra_prize_pool) || 0))
    + Math.max(0, Math.floor(Number(rebuyChipsAdded) || 0))
    + Math.max(0, Math.floor(Number(addonPoolAdded) || 0));
  const gtd = dropGuarantee ? 0 : Math.max(0, Math.floor(Number(t.gtd) || 0));
  return Math.max(gtd, collectedMain);
}

/* --------------------- G4/G5: ITM late-registration gate -------------------- */

export function shouldCloseLateRegAtItm({ playersRemaining, paidPlaces, lateRegOpen }) {
  if (!lateRegOpen) return false;
  return Number(playersRemaining) > 0 && Number(paidPlaces) > 0 && Number(playersRemaining) <= Number(paidPlaces);
}

/* ----------------------- G8: Ocean KO & PKO multipliers --------------------- */

export const OCEAN_KO_TIERS = Object.freeze([
  Object.freeze({ mult: 0.4, weight: 3500 }),
  Object.freeze({ mult: 0.5, weight: 2500 }),
  Object.freeze({ mult: 1.0, weight: 2400 }),
  Object.freeze({ mult: 2.0, weight: 1000 }),
  Object.freeze({ mult: 5.0, weight: 400 }),
  Object.freeze({ mult: 10.0, weight: 140 }),
  Object.freeze({ mult: 25.0, weight: 45 }),
  Object.freeze({ mult: 100.0, weight: 12 }),
  Object.freeze({ mult: 400.0, weight: 3 }),
]);

const OCEAN_KO_TOTAL_WEIGHT = OCEAN_KO_TIERS.reduce((s, r) => s + r.weight, 0);

export function oceanKoMultiplier(rng = secureRandom) {
  let roll = Math.floor(rng() * OCEAN_KO_TOTAL_WEIGHT);
  for (const tier of OCEAN_KO_TIERS) {
    if (roll < tier.weight) return tier.mult;
    roll -= tier.weight;
  }
  return 1.0;
}

/**
 * How an Ocean KO of a known total is paid: half in cash, half onto the winners' bounties, each
 * shared evenly with the odd chips to the first winners.
 */
export function oceanKoSplit(total, winnersCount = 1) {
  return splitOceanTotal(Math.max(1, Math.floor(Number(total) || 0)), winnersCount);
}

/** Half in cash, half carried, each shared evenly with the odd chips to the first winners. */
function splitOceanTotal(amount, winnersCount) {
  const winners = Math.max(1, Math.floor(Number(winnersCount) || 1));
  const cashAmount = Math.floor(amount / 2);
  const carryAmount = amount - cashAmount;
  const split = (amt) => {
    const each = Math.floor(amt / winners);
    const rem = amt - each * winners;
    return Array.from({ length: winners }, (_, i) => each + (i < rem ? 1 : 0));
  };
  return { amount, cashAmount, carryAmount, cashShares: split(cashAmount), bountyAdds: split(carryAmount) };
}

/**
 * An Ocean KO paid from the funded bounty pool. Every entry funds one head of the bounty part;
 * the pool still unpaid is every live head plus a shared reserve. A knockout draws a multiplier
 * on the busted head but pays at most that head plus the reserve: a low draw leaves the rest of
 * the head in the reserve, a high draw spends it. The champion collects the reserve with their
 * own head, so the knockouts and the champion pay out exactly the funded pool. A knockout
 * settled again after a restart keeps the total saved with its first payment (`drawnTotal`).
 */
export function oceanKoSettle({ head = 0, reserve = 0, winnersCount = 1, drawnTotal = null, rng = secureRandom } = {}) {
  const base = Math.max(0, Math.floor(Number(head) || 0));
  const available = base + Math.floor(Number(reserve) || 0);
  const saved = Math.floor(Number(drawnTotal) || 0);
  const drawn = saved > 0 ? null : oceanKoMultiplier(rng);
  const amount = saved > 0 ? saved : Math.max(0, Math.min(Math.round(base * drawn), available));
  const uncapped = drawn != null && amount === Math.round(base * drawn);
  const multiplier = uncapped ? drawn : base > 0 ? Math.round(amount / base * 100) / 100 : 1;
  return { multiplier, ...splitOceanTotal(amount, winnersCount), reserve: available - amount };
}

export function oceanKoPayout(bustedBounty, winnersCount = 1, rng = secureRandom) {
  const base = Math.max(0, Math.floor(Number(bustedBounty) || 0));
  const mult = oceanKoMultiplier(rng);
  return { multiplier: mult, ...oceanKoSplit(Math.max(1, Math.round(base * mult)), winnersCount) };
}

/**
 * What a knockout still owes when a restart lost the pots that decide it: the champion collects
 * it at the end. For an Ocean KO the knockout is worth the bounty times the multiplier that was
 * drawn, so the saved total is used. Working from the original bounty paid 375 where 125 was
 * owed on a 0.5x draw, and nothing where 1,000 was owed on a 4x draw.
 */
export function outstandingBounty({ head = 0, paid = 0, drawnTotal = null } = {}) {
  const worth = drawnTotal ?? head;
  return Math.max(0, Math.floor(Number(worth) || 0) - Math.floor(Number(paid) || 0));
}

/* --------------- G9: Funded Mystery Bounty Fixed Envelope Pool -------------- */

/**
 * Build a funded fixed Mystery Bounty envelope pool summing EXACTLY to `totalBountyPool`.
 * Top envelope ~20% of pool (for >= 8 envelopes), tiered mid-envelopes, and base envelopes.
 */
export function buildMysteryEnvelopePool(totalBountyPool, envelopeCount) {
  const pool = Math.max(0, Math.floor(Number(totalBountyPool) || 0));
  const count = Math.max(1, Math.floor(Number(envelopeCount) || 1));
  if (pool === 0) return { envelopes: [], drawn: [] };
  if (count === 1) return { envelopes: [pool], drawn: [] };

  // Assign tiered relative weights (top jackpot + 2nd tier + 3rd tier + base).
  const weights = [];
  for (let i = 0; i < count; i += 1) {
    if (i === 0) weights.push(count >= 12 ? 12 : count >= 6 ? 6 : 3);
    else if (i <= Math.floor(count * 0.1)) weights.push(4);
    else if (i <= Math.floor(count * 0.25)) weights.push(2);
    else weights.push(1);
  }
  const wSum = weights.reduce((a, b) => a + b, 0);
  const envelopes = weights.map((w) => Math.max(1, Math.floor((pool * w) / wSum)));
  let diff = pool - envelopes.reduce((a, b) => a + b, 0);
  // Adjust cleanly from top downward (or trim from base if pool < count).
  if (diff > 0) {
    envelopes[0] += diff;
  } else if (diff < 0) {
    for (let i = envelopes.length - 1; i >= 0 && diff < 0; i -= 1) {
      const take = Math.min(envelopes[i], -diff);
      envelopes[i] -= take;
      diff += take;
    }
  }
  const filtered = envelopes.filter((v) => v > 0).sort((a, b) => b - a);
  return { envelopes: filtered, drawn: [] };
}

/** Draw one envelope without replacement (returns immutable next pool state + drawn amount). */
export function drawMysteryEnvelope(state, rng = secureRandom) {
  const remaining = Array.isArray(state?.envelopes) ? [...state.envelopes] : [];
  const drawn = Array.isArray(state?.drawn) ? [...state.drawn] : [];
  if (!remaining.length) return { amount: 0, state: { envelopes: [], drawn } };
  const idx = Math.floor(rng() * remaining.length);
  const [amount] = remaining.splice(idx, 1);
  drawn.push(amount);
  return { amount, state: { envelopes: remaining, drawn } };
}

/**
 * The reverse of a draw: an envelope that could not be paid goes back into the pool, so a room
 * saved in the meantime does not record it as drawn. An amount that was never drawn changes nothing.
 */
export function returnMysteryEnvelope(state, amount) {
  const envelopes = Array.isArray(state?.envelopes) ? [...state.envelopes] : [];
  const drawn = Array.isArray(state?.drawn) ? [...state.drawn] : [];
  const index = drawn.lastIndexOf(amount);
  if (index < 0) return { envelopes, drawn };
  drawn.splice(index, 1);
  envelopes.push(amount);
  return { envelopes, drawn };
}

/** Take one envelope of exactly `amount` out of the pool, or null when none is left. */
export function takeMysteryEnvelope(state, amount) {
  const envelopes = Array.isArray(state?.envelopes) ? [...state.envelopes] : [];
  const index = envelopes.indexOf(amount);
  if (index < 0) return null;
  envelopes.splice(index, 1);
  return { envelopes, drawn: [...(Array.isArray(state?.drawn) ? state.drawn : []), amount] };
}

/** How many of the pool's smallest envelopes a big prize is worth at least (GG celebrates it). */
export const BIG_MYSTERY_ENVELOPE_MULTIPLE = 4;

/** Whether a drawn envelope is a big prize: worth at least four of the pool's smallest envelopes. */
export function isBigMysteryEnvelope(amount, state) {
  const all = [...(Array.isArray(state?.envelopes) ? state.envelopes : []), ...(Array.isArray(state?.drawn) ? state.drawn : [])];
  if (all.length < 2) return false;
  return Number(amount) >= BIG_MYSTERY_ENVELOPE_MULTIPLE * Math.min(...all);
}

export function mysteryPoolSummary(state) {
  const remaining = Array.isArray(state?.envelopes) ? state.envelopes : [];
  const drawn = Array.isArray(state?.drawn) ? state.drawn : [];
  const sorted = [...remaining].sort((a, b) => b - a);
  return {
    remainingCount: remaining.length,
    drawnCount: drawn.length,
    totalCount: remaining.length + drawn.length,
    remainingPool: remaining.reduce((a, b) => a + b, 0),
    highestRemaining: sorted[0] || 0,
    topEnvelopes: sorted.slice(0, 5),
    tiers: mysteryTiers(remaining, drawn),
  };
}

/** Each envelope value, highest first, with how many of it are left out of how many there were. */
function mysteryTiers(remaining, drawn) {
  const tiers = new Map();
  for (const value of drawn) tiers.set(value, { value, left: 0, total: (tiers.get(value)?.total || 0) + 1 });
  for (const value of remaining) {
    const tier = tiers.get(value) || { value, left: 0, total: 0 };
    tiers.set(value, { value, left: tier.left + 1, total: tier.total + 1 });
  }
  return [...tiers.values()].sort((a, b) => b.value - a.value);
}

/* --------------- G11/G12/G26: Named GGPoker Blind Structures ---------------- */

// Authentic smooth ~20–25% blind progression (40 levels, safe integers up to 1.5M/3M).
const STANDARD_BB_LADDER = Object.freeze([
  100, 120, 160, 200, 250, 300, 400, 500, 600, 800,
  1000, 1200, 1600, 2000, 2500, 3000, 4000, 5000, 6000, 8000,
  10000, 12000, 16000, 20000, 25000, 30000, 40000, 50000, 60000, 80000,
  100000, 120000, 160000, 200000, 250000, 300000, 400000, 500000, 600000, 800000,
]);

const AOF_STEP_LADDER = Object.freeze([
  [5, 10], [10, 20], [15, 30], [20, 40], [30, 60],
  [50, 100], [75, 150], [100, 200], [150, 300], [200, 400],
  [300, 600], [400, 800], [500, 1000],
]);

export const GG_STRUCTURES = Object.freeze({
  regular: Object.freeze({
    key: 'regular',
    label: 'Regular',
    startBbDepth: 100,
    levelMinutes: 10,
    anteStartLevel: 2,
    anteMode: 'bb',
    anteRatio: 1, // BB ante = 1x BB (standard TDA/GGPoker)
    breakEveryMin: 60,
    breakLenMin: 5,
    breakSyncMinute: 55,
  }),
  turbo: Object.freeze({
    key: 'turbo',
    label: 'Turbo',
    startBbDepth: 100,
    levelMinutes: 5,
    anteStartLevel: 2,
    anteMode: 'bb',
    anteRatio: 1,
    breakEveryMin: 60,
    breakLenMin: 5,
    breakSyncMinute: 55,
  }),
  hyper: Object.freeze({
    key: 'hyper',
    label: 'Hyper',
    startBbDepth: 50,
    levelMinutes: 3,
    anteStartLevel: 1,
    anteMode: 'bb',
    anteRatio: 1,
    breakEveryMin: 60,
    breakLenMin: 5,
    breakSyncMinute: 55,
  }),
  slow: Object.freeze({
    key: 'slow',
    label: 'Deepstack Slow',
    startBbDepth: 200,
    levelMinutes: 15,
    anteStartLevel: 3,
    anteMode: 'bb',
    anteRatio: 1,
    breakEveryMin: 60,
    breakLenMin: 5,
    breakSyncMinute: 55,
  }),
  aof_step: Object.freeze({
    key: 'aof_step',
    label: 'AoF Step Shootout',
    startBbDepth: 8,
    levelMinutes: 1,
    levelEveryHands: 1,
    anteStartLevel: 999,
    anteMode: 'none',
    anteRatio: 0,
    breakEveryMin: 0,
    breakLenMin: 0,
    breakSyncMinute: null,
  }),
});

export function ggStructureProfile(key) {
  const k = String(key || '').toLowerCase();
  return GG_STRUCTURES[k] || null;
}

function roundNiceChip(val) {
  if (val <= 20) return Math.max(2, Math.round(val / 2) * 2);
  if (val <= 100) return Math.round(val / 10) * 10;
  if (val <= 500) return Math.round(val / 20) * 20;
  if (val <= 2000) return Math.round(val / 50) * 50;
  if (val <= 10000) return Math.round(val / 100) * 100;
  if (val <= 100000) return Math.round(val / 1000) * 1000;
  return Math.round(val / 10000) * 10000;
}

export function ggBlindLevels(structureKey, { startingStack = 10_000, levelMinutes = null } = {}) {
  const profile = ggStructureProfile(structureKey);
  if (!profile) return null;
  if (profile.key === 'aof_step') {
    return AOF_STEP_LADDER.map(([sb, bb], i) => ({
      level: i + 1,
      sb,
      bb,
      ante: 0,
      anteMode: 'none',
      minutes: 1,
      hands: 1,
    }));
  }
  const baseBb = Math.max(20, roundNiceChip(Math.max(1000, Number(startingStack) || 10_000) / profile.startBbDepth));
  const scale = baseBb / STANDARD_BB_LADDER[0];
  const mins = Math.max(1, Number(levelMinutes) || profile.levelMinutes);
  return STANDARD_BB_LADDER.map((refBb, i) => {
    const level = i + 1;
    const bb = roundNiceChip(refBb * scale);
    const sb = Math.max(1, Math.round(bb / 2));
    const ante = level >= profile.anteStartLevel ? Math.max(1, Math.round(bb * profile.anteRatio)) : 0;
    return {
      level,
      sb,
      bb,
      ante,
      anteMode: ante > 0 ? profile.anteMode : 'none',
      minutes: mins,
    };
  });
}

export function ggLevelAt(structureKey, level, opts = {}) {
  const levels = ggBlindLevels(structureKey, opts);
  if (!levels || !levels.length) return null;
  const idx = Math.max(0, Math.min(levels.length - 1, Math.floor(Number(level) || 1) - 1));
  return levels[idx];
}

/* --------------------- G13: Scheduled & :55 Sync Breaks --------------------- */

/**
 * Compute the next break window `{ startAt, endAt, durationMs }` for a tournament.
 * If `breakSyncMinute` is set (default 55 for GGPoker hourly :55 breaks), aligns to the
 * next `:55` of the hour. Otherwise uses `breakEveryMin` intervals from `startAt`.
 */
export function nextBreakWindow(t = {}, now = Date.now()) {
  const lenMin = Math.max(0, Number(t.break_len_min ?? t.breakLenMin) || 0);
  const everyMin = Math.max(0, Number(t.break_every_min ?? t.breakEveryMin) || 0);
  if (!lenMin || !everyMin) return null;

  const syncMin = t.break_sync_min ?? t.breakSyncMinute ?? (everyMin === 60 ? 55 : null);
  const durMs = lenMin * MINUTE_MS;

  if (syncMin != null && Number.isFinite(Number(syncMin))) {
    const d = new Date(now);
    const candidate = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), Number(syncMin), 0, 0);
    // If we are inside the current hour's break window, return it.
    if (now >= candidate && now < candidate + durMs) {
      return { startAt: candidate, endAt: candidate + durMs, durationMs: durMs, active: true };
    }
    const nextStart = now < candidate ? candidate : candidate + 60 * MINUTE_MS;
    return { startAt: nextStart, endAt: nextStart + durMs, durationMs: durMs, active: false };
  }

  const startMs = Date.parse(t.start_at || '') || now;
  const intervalMs = everyMin * MINUTE_MS;
  const elapsed = Math.max(0, now - startMs);
  const cycle = Math.floor(elapsed / intervalMs);
  const currentBreakStart = startMs + cycle * intervalMs;
  if (cycle >= 1 && now >= currentBreakStart && now < currentBreakStart + durMs) {
    return { startAt: currentBreakStart, endAt: currentBreakStart + durMs, durationMs: durMs, active: true };
  }
  const nextStart = startMs + (cycle + 1) * intervalMs;
  return { startAt: nextStart, endAt: nextStart + durMs, durationMs: durMs, active: false };
}

/* --------------------- G19: Cancellation Refund Schedule -------------------- */

/**
 * Distribute `pool` across `weights` as whole chips summing EXACTLY to `pool`,
 * assigning rounding remainders to the largest fractional remainders (tie: earlier index).
 */
function distributeProRata(pool, weights) {
  const totalPool = Math.max(0, Math.floor(Number(pool) || 0));
  if (!weights.length || totalPool === 0) return weights.map(() => 0);
  const totalWeight = weights.reduce((a, b) => a + Math.max(0, Number(b) || 0), 0);
  if (totalWeight <= 0) {
    const each = Math.floor(totalPool / weights.length);
    const rem = totalPool - each * weights.length;
    return weights.map((_, i) => each + (i < rem ? 1 : 0));
  }
  const exact = weights.map((w) => (totalPool * Math.max(0, Number(w) || 0)) / totalWeight);
  const floors = exact.map((v) => Math.floor(v));
  let rem = totalPool - floors.reduce((a, b) => a + b, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < rem; k += 1) floors[order[k].i] += 1;
  return floors;
}

/**
 * Adds `amount` to the first `places` rows of a prize ladder, in proportion to what they already
 * pay and to the last chip. Used when money joins a pool after some places have been decided:
 * those places keep their prize and the places still to be played share what was added.
 */
export function addToTopPlaces(ladder, amount, places) {
  const rows = (ladder || []).map((row) => ({ ...row }));
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  const count = Math.min(rows.length, Math.max(0, Math.floor(Number(places) || 0)));
  if (!add || !count) return rows;
  const shares = distributeProRata(add, rows.slice(0, count).map((row) => Math.max(0, Number(row.amount) || 0)));
  for (let i = 0; i < count; i += 1) rows[i].amount = (Number(rows[i].amount) || 0) + shares[i];
  return rows;
}

/**
 * GGPoker Refund Policy (HR Refund Policy, Gap G19):
 * - 'before_start': full buy-in + fee per registrant
 * - 'pre_itm': return fee + current bounty; split collected prize pool 50% equal + 50% by chip count
 * - 'itm': return fee + current bounty; give each survivor the next prize, split remaining pool by chip count
 */
export function computeCancellationRefunds({
  phase = 'before_start',
  survivors = [],
  collectedPool = 0,
  buyinPerPlayer = 0,
  feePerPlayer = 0,
  nextPrize = 0,
} = {}) {
  const list = Array.isArray(survivors) ? survivors : [];
  if (!list.length) return [];

  if (phase === 'before_start') {
    const full = Math.max(0, Math.floor(Number(buyinPerPlayer) || 0)) + Math.max(0, Math.floor(Number(feePerPlayer) || 0));
    return list.map((p) => ({
      id: p.id,
      nick: p.nick || '',
      feeRefund: Math.max(0, Math.floor(Number(feePerPlayer) || 0)),
      bountyRefund: 0,
      poolShare: Math.max(0, Math.floor(Number(buyinPerPlayer) || 0)),
      totalRefund: full,
    }));
  }

  const fee = Math.max(0, Math.floor(Number(feePerPlayer) || 0));
  const pool = Math.max(0, Math.floor(Number(collectedPool) || 0));
  const stacks = list.map((p) => Math.max(0, Number(p.stack) || 0));

  if (phase === 'itm') {
    const floorPrize = Math.min(Math.floor(pool / list.length), Math.max(0, Math.floor(Number(nextPrize) || 0)));
    const remainingPool = Math.max(0, pool - floorPrize * list.length);
    const chipShares = distributeProRata(remainingPool, stacks);
    return list.map((p, i) => {
      const bounty = Math.max(0, Math.floor(Number(p.bounty) || 0));
      const poolShare = floorPrize + chipShares[i];
      return {
        id: p.id,
        nick: p.nick || '',
        feeRefund: fee,
        bountyRefund: bounty,
        poolShare,
        totalRefund: fee + bounty + poolShare,
      };
    });
  }

  // Default running pre-ITM: 50% equal + 50% proportional to chip stack.
  const equalHalf = Math.floor(pool / 2);
  const chipHalf = pool - equalHalf;
  const equalShares = distributeProRata(equalHalf, list.map(() => 1));
  const chipShares = distributeProRata(chipHalf, stacks);
  return list.map((p, i) => {
    const bounty = Math.max(0, Math.floor(Number(p.bounty) || 0));
    const poolShare = equalShares[i] + chipShares[i];
    return {
      id: p.id,
      nick: p.nick || '',
      feeRefund: fee,
      bountyRefund: bounty,
      poolShare,
      totalRefund: fee + bounty + poolShare,
    };
  });
}

/* --------------------- G20: Generalized MTT ICM Chop ------------------------ */

/**
 * Malmuth–Harville ICM prize split for 2..9 finalists (deterministic whole chips
 * summing exactly to `remainingPrizes` sum).
 */
export function computeMttIcmSplits(players, remainingPrizes) {
  const list = (players || []).map((p) => ({ id: p.id, nick: p.nick || '', stack: Math.max(0, Number(p.stack) || 0) }));
  const prizes = (remainingPrizes || []).map((v) => Math.max(0, Math.floor(Number(v) || 0)));
  const pool = prizes.reduce((a, b) => a + b, 0);
  if (!list.length) return [];
  if (list.length === 1) return [{ id: list[0].id, nick: list[0].nick, stack: list[0].stack, amount: pool }];

  const totalChips = list.reduce((a, p) => a + p.stack, 0);
  if (totalChips <= 0) {
    const shares = distributeProRata(pool, list.map(() => 1));
    return list.map((p, i) => ({ ...p, amount: shares[i] }));
  }

  // Exact Malmuth-Harville recursion for every deal size (2..9 finalists; nine take about
  // 15 ms). Larger fields, which no deal reaches, use a chip chop above a common floor.
  const n = list.length;
  const depth = Math.min(n, prizes.length);
  const equities = new Float64Array(n);

  if (n <= 9) {
    const used = new Uint8Array(n);
    const recurse = (placeIdx, remChips, prob) => {
      if (placeIdx >= depth || remChips <= 0 || prob < 1e-12) return;
      const prize = prizes[placeIdx] || 0;
      for (let i = 0; i < n; i += 1) {
        if (used[i] || list[i].stack <= 0) continue;
        const pWin = list[i].stack / remChips;
        const nextProb = prob * pWin;
        equities[i] += nextProb * prize;
        if (placeIdx + 1 < depth) {
          used[i] = 1;
          recurse(placeIdx + 1, remChips - list[i].stack, nextProb);
          used[i] = 0;
        }
      }
    };
    recurse(0, totalChips, 1);
  } else {
    // 10+ players: the last prize is a floor only when every player is paid one; otherwise
    // the floors alone would exceed the pool.
    const floor = n <= prizes.length ? (prizes[n - 1] || 0) : 0;
    const excess = Math.max(0, pool - floor * n);
    for (let i = 0; i < n; i += 1) {
      equities[i] = floor + excess * (list[i].stack / totalChips);
    }
  }

  // Convert floating equities to exact integer chips summing to pool.
  const floors = Array.from(equities, (v) => Math.floor(v));
  let rem = pool - floors.reduce((a, b) => a + b, 0);
  const order = Array.from(equities, (v, i) => ({ i, frac: v - floors[i], stack: list[i].stack }))
    .sort((a, b) => b.frac - a.frac || b.stack - a.stack || a.i - b.i);
  for (let k = 0; k < rem; k += 1) floors[order[k].i] += 1;

  return list.map((p, i) => ({
    id: p.id,
    nick: p.nick,
    stack: p.stack,
    amount: floors[i],
  }));
}

export function isDealAllowedForTournament(t = {}) {
  if (!t) return false;
  if (t.mysteryBattle || t.ruleset === 'play_mystery_battle') return false;
  if (t.game === 'spingold' || t.spin) return false;
  if (t.mode === 'SATELLITE' || t.mode === 'FLIPOUT') return false;
  return true;
}

/* --------------------- G22: Featured Final Table Rules ---------------------- */

/**
 * Roll blinds back (or forward) at Featured Final Table start so average stack is
 * at least 40 BB (and at most 100 BB if deeper), matching GGPoker FFT policy.
 */
export function computeFftBlindAdjustment(structure, currentLevel, stacks) {
  if (!Array.isArray(structure) || !structure.length || !Array.isArray(stacks) || !stacks.length) {
    return { level: Math.max(1, Number(currentLevel) || 1), adjusted: false, avgBb: 0 };
  }
  const avgStack = stacks.reduce((a, s) => a + Math.max(0, Number(s) || 0), 0) / stacks.length;
  let idx = Math.max(0, Math.min(structure.length - 1, Math.floor(Number(currentLevel) || 1) - 1));
  const curBb = Math.max(1, Number(structure[idx].bb) || 1);
  let avgBb = avgStack / curBb;
  const origIdx = idx;

  if (avgBb < FFT_MIN_AVG_BB) {
    while (idx > 0 && avgStack / Math.max(1, structure[idx].bb) < FFT_MIN_AVG_BB) {
      idx -= 1;
    }
  } else if (avgBb > FFT_MAX_AVG_BB) {
    while (idx < structure.length - 1 && avgStack / Math.max(1, structure[idx + 1].bb) >= FFT_MIN_AVG_BB && avgStack / Math.max(1, structure[idx].bb) > FFT_MAX_AVG_BB) {
      idx += 1;
    }
  }
  avgBb = avgStack / Math.max(1, structure[idx].bb);
  return {
    level: structure[idx].level ?? idx + 1,
    adjusted: idx !== origIdx,
    direction: idx < origIdx ? 'rollback' : idx > origIdx ? 'rollforward' : 'none',
    avgBb: Number(avgBb.toFixed(1)),
  };
}

/**
 * Featured Final Table seat selection order:
 * Smallest stack picks first, chip leader picks last.
 * Equal stacks: earlier registrant picks later (higher `registeredAt` picks earlier).
 */
export function fftSeatSelectionOrder(players) {
  return [...(players || [])].sort((a, b) =>
    (Number(a.stack) || 0) - (Number(b.stack) || 0)
    || (Number(b.registeredAt) || 0) - (Number(a.registeredAt) || 0)
    || String(a.id).localeCompare(String(b.id)));
}

/**
 * Featured Final Table Chess Clock:
 * remainingTimeBank + average Tournament M (minutes), clamped to 1–15 min.
 */
export function computeFftChessClockMs({
  remainingTimeBankMs = 0,
  totalChips = 0,
  sb = 0,
  bb = 0,
  ante = 0,
  playersCount = 1,
  anteMode = 'bb',
} = {}) {
  const n = Math.max(1, Number(playersCount) || 1);
  const orbitCost = Math.max(1, Number(sb) + Number(bb) + (anteMode === 'bb' ? Number(ante) : Number(ante) * n));
  const avgM = Number(totalChips) / orbitCost / n;
  const rawMs = Math.max(0, Number(remainingTimeBankMs) || 0) + Math.round(avgM * MINUTE_MS);
  return Math.max(FFT_CHESS_MIN_MS, Math.min(FFT_CHESS_MAX_MS, rawMs));
}

/* --------------- G24 / G25 / G28: Protection, Cutoff, Limits ---------------- */

export function ggBubbleProtectedPlaces(entrants) {
  const n = Math.floor(Number(entrants) || 0);
  return [10, 100, 500, 1000, 2000, 3000, 4000, 6000, 8000, 10000].filter((k) => n >= k).length;
}

export function ggEarlyBirdBonusChips(startingStack, bonusPct = 10) {
  const stack = Math.max(0, Math.floor(Number(startingStack) || 0));
  const pct = Math.max(0, Math.min(100, Number(bonusPct) || 0));
  return Math.floor((stack * pct) / 100);
}

export function canUnregisterEntry({ tournament, entry, now = Date.now() }) {
  if (!tournament || !entry) return { ok: false, error: 'Registration not found' };
  if (entry.locked || entry.satellite_locked) {
    return { ok: false, error: 'Satellite and giveaway entries cannot be unregistered' };
  }
  if (tournament.status !== 'registering') {
    return { ok: false, error: 'Tournament has already started' };
  }
  const cutoffMin = Math.max(0, Number(tournament.unreg_cutoff_min ?? 0) || 0);
  if (cutoffMin > 0) {
    const startMs = Date.parse(tournament.start_at || '');
    if (Number.isFinite(startMs) && startMs - now < cutoffMin * MINUTE_MS) {
      return { ok: false, error: `Unregistration closes ${cutoffMin} minutes before start` };
    }
  }
  return { ok: true };
}

/* --------------------- Phased / Day 1 & Time-Limited ------------------------ */

/**
 * Resolve advancing stacks from multiple Day 1 flights into Day 2 / Final Phase:
 * - 'best': carry only the largest qualifying stack per player
 * - 'combine': sum all qualifying stacks (and bounties) per player
 */
export function resolvePhaseQualifiers(qualifiers, carryMode = 'best') {
  const byUser = new Map();
  for (const q of qualifiers || []) {
    const uid = q.userId ?? q.user_id;
    const stack = Math.max(0, Math.floor(Number(q.stack) || 0));
    const bounty = Math.max(0, Math.floor(Number(q.bounty) || 0));
    const existing = byUser.get(uid);
    if (!existing) {
      byUser.set(uid, { userId: uid, nick: q.nick || '', stack, bounty, flights: 1 });
    } else if (carryMode === 'combine') {
      existing.stack += stack;
      existing.bounty += bounty;
      existing.flights += 1;
    } else if (stack > existing.stack) {
      existing.stack = stack;
      existing.bounty = Math.max(existing.bounty, bounty);
      existing.flights += 1;
    } else {
      existing.flights += 1;
    }
  }
  return [...byUser.values()].sort((a, b) => b.stack - a.stack);
}

/**
 * Time-Limited Survival cutoff: keep top `topN` players by stack, eliminate the rest,
 * and roll eliminated players' bounties into the prize pool.
 */
export function evaluateTimeLimitSurvival(alivePlayers, topN) {
  const n = Math.max(1, Math.floor(Number(topN) || 1));
  const sorted = [...(alivePlayers || [])].sort((a, b) =>
    (Number(b.stack) || 0) - (Number(a.stack) || 0) || String(a.id).localeCompare(String(b.id)));
  const survivors = sorted.slice(0, n);
  const eliminated = sorted.slice(n);
  const rolledBounties = eliminated.reduce((sum, p) => sum + Math.max(0, Math.floor(Number(p.bounty) || 0)), 0);
  return { survivors, eliminated, rolledBounties };
}
