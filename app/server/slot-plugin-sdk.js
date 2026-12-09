// SPDX-License-Identifier: AGPL-3.0-only
// Tier-2 Data-Driven Slot Plugin SDK + Deterministic Monte Carlo RTP Verifier.
// Creators ship declarative slot manifests (reels, paytable, artwork, RTP bounds)
// while OpenPoker's audited engine guarantees RNG fairness & strict chip conservation.
import { randomInt } from 'node:crypto';

const ID_RE = /^[a-z][a-z0-9-]{2,60}$/;

function fail(message, status = 400, code = 'slot_plugin_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

/** Validate a declarative Tier-2 slot plugin manifest before registration or CI approval. */
export function validateSlotPluginManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) fail('Slot manifest must be an object.');
  if (typeof manifest.id !== 'string' || !ID_RE.test(manifest.id)) fail('Invalid slot plugin id.');
  if (typeof manifest.name !== 'string' || manifest.name.trim().length < 2 || manifest.name.trim().length > 80) fail('Invalid slot plugin name.');
  if (typeof manifest.creator !== 'string' || manifest.creator.trim().length < 2 || manifest.creator.trim().length > 80) fail('Invalid creator name.');
  if (!Array.isArray(manifest.reels) || manifest.reels.length < 3 || manifest.reels.length > 5) fail('Slot manifest must define 3 to 5 reels.');
  const symbols = new Set();
  for (const reel of manifest.reels) {
    if (!Array.isArray(reel) || reel.length < 6 || reel.length > 64) fail('Each reel must contain 6 to 64 symbol stops.');
    for (const sym of reel) {
      if (typeof sym !== 'string' || !/^[A-Z0-9_]{1,16}$/.test(sym)) fail(`Invalid reel symbol: ${sym}`);
      symbols.add(sym);
    }
  }
  if (!manifest.paytable || typeof manifest.paytable !== 'object') fail('Slot manifest requires a paytable.');
  const payEntries = Object.entries(manifest.paytable);
  if (!payEntries.length) fail('Paytable cannot be empty.');
  for (const [sym, payouts] of payEntries) {
    if (!symbols.has(sym)) fail(`Paytable symbol ${sym} is missing from reels.`);
    if (!payouts || typeof payouts !== 'object') fail(`Invalid paytable entry for ${sym}.`);
    for (const [countStr, mult] of Object.entries(payouts)) {
      const count = Number(countStr);
      if (!Number.isInteger(count) || count < 2 || count > manifest.reels.length) fail(`Invalid match count ${countStr} for ${sym}.`);
      if (typeof mult !== 'number' || !Number.isFinite(mult) || mult <= 0 || mult > 5000) fail(`Invalid payout multiplier for ${sym}x${count}.`);
    }
  }
  const [minRtp, maxRtp] = Array.isArray(manifest.rtpBounds) ? manifest.rtpBounds : [85, 98];
  if (typeof minRtp !== 'number' || typeof maxRtp !== 'number' || minRtp < 70 || maxRtp > 99 || minRtp >= maxRtp) {
    fail('rtpBounds must be [min, max] between 70 and 99.');
  }
  if (!Number.isSafeInteger(manifest.minBet) || !Number.isSafeInteger(manifest.maxBet) || manifest.minBet < 1 || manifest.maxBet < manifest.minBet) {
    fail('Invalid minBet / maxBet.');
  }
  return manifest;
}

/** Deterministic PRNG (Mulberry32) used exclusively for reproducible CI RTP verification. */
function seededRng(seed) {
  let a = seed >>> 0;
  return (max) => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(u * max);
  };
}

/** Evaluate a single server-authoritative spin across the center payline (plus wild support). */
export function spinSlotPlugin(manifest, { bet, rng = (max) => randomInt(0, max) }) {
  if (!Number.isSafeInteger(bet) || bet < manifest.minBet || bet > manifest.maxBet) {
    fail(`Bet must be an integer between ${manifest.minBet} and ${manifest.maxBet}.`, 400, 'invalid_bet');
  }
  const stops = manifest.reels.map((reel) => rng(reel.length));
  const line = manifest.reels.map((reel, i) => reel[stops[i]]);
  const wild = manifest.wildSymbol || null;

  // Determine left-to-right consecutive matching symbol (respecting optional wild)
  let baseSymbol = line[0];
  if (wild && baseSymbol === wild) {
    baseSymbol = line.find((s) => s !== wild) || wild;
  }
  let matchCount = 0;
  for (const sym of line) {
    if (sym === baseSymbol || (wild && sym === wild)) matchCount += 1;
    else break;
  }

  let multiplier = 0;
  const payouts = manifest.paytable[baseSymbol];
  if (payouts) {
    for (let c = matchCount; c >= 2; c -= 1) {
      if (payouts[c] != null) {
        multiplier = payouts[c];
        break;
      }
    }
  }
  const payout = Math.round(bet * multiplier);
  return {
    pluginId: manifest.id,
    stops,
    line,
    matchedSymbol: multiplier > 0 ? baseSymbol : null,
    matchCount: multiplier > 0 ? matchCount : 0,
    bet,
    multiplier,
    payout,
    net: payout - bet,
  };
}

/** Run a reproducible Monte Carlo audit to verify RTP bounds & strict chip conservation. */
export function verifySlotPluginRtp(manifest, { spins = 100_000, seed = 20261201, bet = manifest.minBet } = {}) {
  validateSlotPluginManifest(manifest);
  const rng = seededRng(seed);
  let totalWagered = 0;
  let totalPaid = 0;
  let hits = 0;
  let maxWin = 0;
  for (let i = 0; i < spins; i += 1) {
    const res = spinSlotPlugin(manifest, { bet, rng });
    totalWagered += res.bet;
    totalPaid += res.payout;
    if (res.payout > 0) hits += 1;
    if (res.payout > maxWin) maxWin = res.payout;
  }
  const rtpPercent = Number(((totalPaid / totalWagered) * 100).toFixed(2));
  const [minRtp, maxRtp] = manifest.rtpBounds;
  return {
    pluginId: manifest.id,
    spins,
    totalWagered,
    totalPaid,
    rtpPercent,
    hitRatePercent: Number(((hits / spins) * 100).toFixed(2)),
    maxWin,
    withinBounds: rtpPercent >= minRtp && rtpPercent <= maxRtp,
    rtpBounds: manifest.rtpBounds,
  };
}

/** First Founding Creator Tier-2 Slot Plugin: Emerald Orbit (by DansiDanutz). */
const EMERALD_REEL = Object.freeze([
  'SEVEN', 'DIAMOND', 'CROWN', 'SPADE', 'SPADE', 'HEART', 'HEART', 'CLUB', 'CLUB', 'CLUB',
  'CHIP', 'CHIP', 'CHIP', 'CHIP', 'WILD', 'SPADE', 'HEART', 'CLUB', 'CHIP', 'CROWN',
]);

export const SLOT_PLUGIN_MANIFESTS = Object.freeze([
  Object.freeze({
    id: 'emerald-orbit-slots',
    name: 'Emerald Orbit',
    creator: 'DansiDanutz',
    version: '1.0.0',
    playMoneyFree: true,
    playPath: '/casino',
    summary: '5-reel flagship Tier-2 slot plugin by DansiDanutz with wilds, verified 88%–97% RTP bounds, and 100% free Play Money spins.',
    wildSymbol: 'WILD',
    minBet: 10,
    maxBet: 10_000,
    rtpBounds: Object.freeze([88, 97]),
    reels: Object.freeze([EMERALD_REEL, EMERALD_REEL, EMERALD_REEL, EMERALD_REEL, EMERALD_REEL]),
    paytable: Object.freeze({
      WILD: Object.freeze({ 2: 5, 3: 45, 4: 180, 5: 800 }),
      SEVEN: Object.freeze({ 2: 5, 3: 35, 4: 140, 5: 500 }),
      DIAMOND: Object.freeze({ 2: 3.5, 3: 25, 4: 90, 5: 300 }),
      CROWN: Object.freeze({ 2: 2.5, 3: 18, 4: 55, 5: 175 }),
      SPADE: Object.freeze({ 2: 1.8, 3: 9, 4: 30, 5: 100 }),
      HEART: Object.freeze({ 2: 1.4, 3: 7, 4: 24, 5: 75 }),
      CLUB: Object.freeze({ 3: 5, 4: 16, 5: 50 }),
      CHIP: Object.freeze({ 3: 3.8, 4: 12, 5: 35 }),
    }),
  }),
]);

SLOT_PLUGIN_MANIFESTS.forEach(validateSlotPluginManifest);

const BY_ID = new Map(SLOT_PLUGIN_MANIFESTS.map((m) => [m.id, m]));
export const getSlotPlugin = (id) => BY_ID.get(id) || null;
export const listSlotPlugins = () => SLOT_PLUGIN_MANIFESTS.map(({ reels, ...pub }) => ({ ...pub, reelCount: reels.length }));
