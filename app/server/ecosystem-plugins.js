// SPDX-License-Identifier: AGPL-3.0-only
// OpenPlayers.live & OpenPoker Ecosystem Registry:
// Founding creators, launch plugins (DansiDanutz, NervixPay, Nervix World),
// and 2-layer revenue tariffs (Creator Plugin Fee vs Platform Runtime Meter).

import { CASINO_MARKETPLACE_PLUGINS, CASINO_MARKETPLACE_PLUGIN_IDS } from './casino-marketplace-plugins.js';

export const MIN_CASH_HOUR_CENTS = 100; // Hard floor: $1.00/hour minimum — never free or too cheap
export const MIN_TOURNAMENT_PLAYER_CENTS = 25; // Hard floor: $0.25/registered player minimum

export const ECOSYSTEM_TARIFFS = Object.freeze({
  currency: 'USD',
  creator_royalty_bps: 2000, // 20% platform royalty deducted from creator prepaid credits
  organizer_membership_cents: 900,
  contributor_membership_cents: 900,
  cash_table_setup_cents: 1000,
  table_edit_cents: 200, // $2 credit fee to edit a cash table -> mints a NEW immutable Table ID
  cash_hour_floor_cents: MIN_CASH_HOUR_CENTS,
  cash_hour_tiers: Object.freeze([
    Object.freeze({ through: 50, cents: 500 }),
    Object.freeze({ through: 100, cents: 400 }),
    Object.freeze({ through: 200, cents: 300 }),
    Object.freeze({ through: 500, cents: 200 }),
    Object.freeze({ through: null, cents: 100 }),
  ]),
  tournament_creator_fixed_cents: 500, // Creator fixed fee per tournament created
  tournament_player_cents: 35, // Platform meter: $0.35 per registered player (1..99 entrants)
  tournament_player_volume_threshold: 100,
  tournament_player_volume_cents: 25, // Platform meter: $0.25 per registered player (100+ entrants)
  spin_setup_cents: 300,
  spin_launch_cents: 50, // Platform meter: $0.50 per Spin table launched
  slot_thousand_spins_cents: 75, // Platform meter: $0.75 per 1,000 slot spins
  cash_chips_pack_chips: 10_000,
  cash_chips_pack_cents: 100, // $1 per 10,000 wholesale Cash Chips
  nervixpay_fee_bps: 20, // 0.2% NervixPay merchant fee credit (max $2)
  nervixpay_fee_cap_cents: 200,
});

// Boot invariant: fewer hours = higher rate, more hours = lower rate, strictly above hard floor (never free).
for (let i = 0; i < ECOSYSTEM_TARIFFS.cash_hour_tiers.length; i += 1) {
  const tier = ECOSYSTEM_TARIFFS.cash_hour_tiers[i];
  if (!Number.isSafeInteger(tier.cents) || tier.cents < MIN_CASH_HOUR_CENTS) {
    throw new Error('Cash hourly tariff must never fall below the hard minimum floor.');
  }
  if (i > 0 && tier.cents >= ECOSYSTEM_TARIFFS.cash_hour_tiers[i - 1].cents) {
    throw new Error('Cash hourly tiers must strictly decrease with higher played hours.');
  }
}

/** Volume-discount hourly pricing summary: fewer hours = higher rate, many hours = lower rate, hard floor >= $1/hr. */
export function cashHourTierSummary(paidHours) {
  if (!Number.isSafeInteger(paidHours) || paidHours < 0 || paidHours > 100_000_000) {
    throw Object.assign(new Error('Paid hours must be a bounded non-negative integer.'), { status: 400, code: 'invalid_hours' });
  }
  const nextHour = paidHours + 1;
  const tiers = ECOSYSTEM_TARIFFS.cash_hour_tiers;
  const idx = tiers.findIndex((tier) => tier.through === null || nextHour <= tier.through);
  const current = tiers[idx === -1 ? tiers.length - 1 : idx];
  const nextTier = idx >= 0 && idx < tiers.length - 1 ? tiers[idx + 1] : null;
  const rateCents = Math.max(MIN_CASH_HOUR_CENTS, current.cents);
  return {
    paid_hours: paidHours,
    next_hour: nextHour,
    next_hour_cents: rateCents,
    floor_cents: MIN_CASH_HOUR_CENTS,
    at_floor: nextTier === null,
    hours_until_next_discount: nextTier ? Math.max(1, current.through - paidHours) : null,
    next_discount_cents: nextTier ? Math.max(MIN_CASH_HOUR_CENTS, nextTier.cents) : null,
  };
}

/** Exact integer cents platform fee for registered tournament entrants. */
export function tournamentPlayerFeeCents(entrants) {
  if (!Number.isSafeInteger(entrants) || entrants < 0 || entrants > 1_000_000) {
    throw Object.assign(new Error('Tournament entrants must be a bounded non-negative integer.'), { status: 400, code: 'invalid_entrants' });
  }
  if (entrants === 0) return 0;
  const rate = entrants >= ECOSYSTEM_TARIFFS.tournament_player_volume_threshold
    ? ECOSYSTEM_TARIFFS.tournament_player_volume_cents
    : ECOSYSTEM_TARIFFS.tournament_player_cents;
  return entrants * rate;
}

/** Exact integer cents platform fee for 1,000-spin slot metering (rounded up per 1,000 block). */
export function slotSpinMeterCents(spins) {
  if (!Number.isSafeInteger(spins) || spins < 0 || spins > 1_000_000_000) {
    throw Object.assign(new Error('Slot spins must be a bounded non-negative integer.'), { status: 400, code: 'invalid_spins' });
  }
  if (spins === 0) return 0;
  const blocks = Math.ceil(spins / 1000);
  return blocks * ECOSYSTEM_TARIFFS.slot_thousand_spins_cents;
}

export const FOUNDING_CREATORS = Object.freeze([
  Object.freeze({
    id: 'creator-dansidanutz',
    handle: 'DansiDanutz',
    display_name: 'DansiDanutz',
    kind: 'individual',
    role: 'Founder & Core Engine Creator',
    verified: true,
    summary: 'Creator of the OpenPoker core poker engine, Cash Games Manager, Tournaments Manager, Spin & Go Manager, 3D Card Squeeze, Rake Lab, and the original casino floor: six table games and six slots with their own art, motion and sound.',
    plugins: Object.freeze(['cash-games-manager', 'tournaments-manager', 'spin-and-go-manager', 'squeeze-3d', 'emerald-orbit-slots', 'club-entry', 'rake-lab', ...CASINO_MARKETPLACE_PLUGIN_IDS]),
  }),
  Object.freeze({
    id: 'creator-nervixpay',
    handle: 'NervixPay',
    display_name: 'NervixPay',
    kind: 'company',
    role: 'Official Non-Custodial P2P Payment Creator',
    verified: true,
    summary: 'Non-custodial crypto commerce workspace powering direct wallet-to-wallet payments for Marketplace plugins, platform credits, and Club Subscriptions across OpenPlayers.live and Nervix World.',
    plugins: Object.freeze(['nervixpay-commerce']),
  }),
  Object.freeze({
    id: 'creator-nervix-world',
    handle: 'NervixWorld',
    display_name: 'Nervix World',
    kind: 'company',
    role: 'Official 3D City & Salon Ecosystem Creator',
    verified: true,
    summary: 'Connects OpenPlayers.live Organizer Cards to 3D business salons in Fountain Square (including the OpenPoker salon door), unified Club Subscription Passes, and cross-app badges.',
    plugins: Object.freeze(['nervix-world-bridge']),
  }),
]);

const casinoOriginal = (plugin) => Object.freeze({
  id: plugin.id,
  slug: plugin.id,
  name: plugin.name,
  category: plugin.id.startsWith('slot-') ? 'slots' : 'casino',
  tier: 'original',
  creator_id: 'creator-dansidanutz',
  creator_name: plugin.creator,
  status: 'available',
  play_money_free: true,
  play_path: plugin.play_path,
  summary: plugin.summary,
  creator_fee: 'Free',
  platform_meter: 'None in Play Money',
  highlights: Object.freeze(['Original art, motion and sound', 'Every result is drawn by the server', 'Each club shows or hides it']),
});

export const ECOSYSTEM_PLUGINS = Object.freeze([
  Object.freeze({
    id: 'cash-games-manager',
    slug: 'cash-games-manager',
    name: 'Cash Table Manager',
    category: 'games',
    tier: 'core',
    creator_id: 'creator-dansidanutz',
    creator_name: 'DansiDanutz',
    status: 'available',
    play_money_free: true,
    play_path: '/',
    summary: 'Launch private Hold’em, PLO 4/5/6, and Short Deck cash tables inside your Organizer Card with configurable stakes, buy-ins, and 2%–5% rake burn.',
    creator_fee: '$10 setup per cash table created',
    platform_meter: 'First-Card-Dealt hourly meter ($5→$1/hr) + $2 Table Edit (mints new immutable Table ID)',
    highlights: Object.freeze([
      'Immutable Table ID per configuration — every edit issues a new Table ID',
      'First hour deducts automatically when the first card is dealt',
      'Rake burns circulating Cash Chips into an immutable burn ledger',
    ]),
  }),
  Object.freeze({
    id: 'tournaments-manager',
    slug: 'tournaments-manager',
    name: 'Tournaments Manager',
    category: 'games',
    tier: 'core',
    creator_id: 'creator-dansidanutz',
    creator_name: 'DansiDanutz',
    status: 'available',
    play_money_free: true,
    play_path: '/tournaments',
    summary: 'Host multi-table Standard, Bounty, Mystery Bounty, Satellite, and Flip & Go tournaments inside your Organizer Card.',
    creator_fee: '$5 fixed per tournament created',
    platform_meter: '$0.35 per registered player ($0.25 at 100+ players)',
    highlights: Object.freeze([
      '2-layer revenue split: fixed Creator fee + per-registered-player Platform meter',
      'Transferable organizer-scoped tickets and multi-flight balancing',
      '100% free testing in Play Money before going live',
    ]),
  }),
  Object.freeze({
    id: 'spin-and-go-manager',
    slug: 'spin-and-go-manager',
    name: 'Spin & Go Manager',
    category: 'games',
    tier: 'core',
    creator_id: 'creator-dansidanutz',
    creator_name: 'DansiDanutz',
    status: 'available',
    play_money_free: true,
    play_path: '/',
    summary: 'Run fast 3-player Jackpot Sit & Go tables with server-enforced multipliers, prepaid tickets, and configurable 2%–5% rake.',
    creator_fee: '$3 setup per Spin lobby',
    platform_meter: '$0.50 per Spin table started',
    highlights: Object.freeze([
      'Instant 3-max format with transferable Spin entry tickets',
      'Server-authoritative outcome & chip conservation',
      'Free Play Money trial for every player and contributor',
    ]),
  }),
  Object.freeze({
    id: 'nervixpay-commerce',
    slug: 'nervixpay-commerce',
    name: 'NervixPay Direct P2P Commerce',
    category: 'commerce',
    tier: 'ecosystem',
    creator_id: 'creator-nervixpay',
    creator_name: 'NervixPay',
    status: 'available',
    play_money_free: true,
    play_path: '/cashier?tab=nervixpay',
    summary: 'Official non-custodial wallet-to-wallet crypto checkout plugin for OpenPlayers.live and Nervix World. Pays creators and club subscriptions directly with zero fund custody.',
    creator_fee: 'Direct P2P merchant links (0.2% NervixPay fee credit, max $2)',
    platform_meter: '20% Marketplace royalty deducted from Creator prepaid credits on paid plugin sales',
    highlights: Object.freeze([
      'Direct wallet-to-wallet settlement on Polygon USDC and BNB Chain USDT/USDC',
      'Device-authorized merchant connection — bearer tokens stay encrypted server-side',
      'Shared commerce plugin across OpenPlayers.live and Nervix World businesses',
    ]),
  }),
  Object.freeze({
    id: 'nervix-world-bridge',
    slug: 'nervix-world-bridge',
    name: 'Nervix World 3D Salon & Bridge',
    category: 'world',
    tier: 'ecosystem',
    creator_id: 'creator-nervix-world',
    creator_name: 'Nervix World',
    status: 'available',
    play_money_free: true,
    play_path: '/marketplace?plugin=nervix-world-bridge',
    summary: 'Bridge your OpenPlayers.live Organizer Card into a 3D business salon in Nervix World (Fountain Square), uniting Club Subscriptions, badges, and live poker tables.',
    creator_fee: 'Official ecosystem plugin — Founding 25 & Club Salon integration',
    platform_meter: 'Included with active Organizer membership; 20% royalty on paid salon upgrades',
    highlights: Object.freeze([
      'One-click portal between OpenPlayers.live tables and Nervix World Fountain Square salon',
      'Unified Club Subscription Pass unlocks both your poker club and 3D salon perks',
      'Built for Founding 25 merchant showcases and sponsored launch freerolls',
    ]),
  }),
  Object.freeze({
    id: 'cash-chips-pack',
    slug: 'cash-chips-pack',
    name: 'Cash Chips Assets (Wholesale Packs)',
    category: 'assets',
    tier: 'platform',
    creator_id: 'creator-dansidanutz',
    creator_name: 'OpenPlayers.live',
    status: 'available',
    play_money_free: false,
    play_path: '/organiser?tab=transfers',
    summary: 'Wholesale organizer-scoped Cash Chip packs ($1 per 10,000 chips). Assign your own display unit (EUR, USD, RON, PTS), transfer chips to players, and replenish as table rake burns circulating supply.',
    creator_fee: 'Platform Asset — 100% OpenPlayers.live',
    platform_meter: '$1 in Organizer Credits per 10,000 Cash Chips (100,000 included monthly)',
    highlights: Object.freeze([
      'Strictly isolated per-organizer ledger — never mixes with Play Money or other clubs',
      '2-way club transfers: Send Chips to players & Return Chips to Organizer',
      'Table rake permanently burns chips into the immutable burn account',
    ]),
  }),
  Object.freeze({
    id: 'squeeze-3d',
    slug: 'squeeze-3d',
    name: '3D Card Squeeze',
    category: 'customization',
    tier: 'core',
    creator_id: 'creator-dansidanutz',
    creator_name: 'DansiDanutz',
    status: 'available',
    play_money_free: true,
    play_path: '/',
    summary: 'Interactive 3D hole-card peel animation. Free in Play Money, or $1/month ($10 lifetime) in Platform Credits.',
    creator_fee: '$1/month or $10 lifetime',
    platform_meter: 'Paid in Platform Credits; 20% royalty model for 3rd-party cosmetics',
    highlights: Object.freeze([
      'Try free immediately on any Play Money table',
      'Zero auto-renew traps — manual renewal or one-time lifetime unlock',
      'Template for future 3rd-party table themes, card decks, and animations',
    ]),
  }),
  Object.freeze({
    id: 'emerald-orbit-slots',
    slug: 'emerald-orbit-slots',
    name: 'Emerald Orbit Slots',
    category: 'slots',
    tier: 'slot-sdk',
    creator_id: 'creator-dansidanutz',
    creator_name: 'DansiDanutz',
    status: 'available',
    play_money_free: true,
    play_path: '/casino',
    summary: 'Flagship 5-reel Tier-2 Creator Slot Plugin with wilds, deterministic 100k-spin Monte Carlo RTP verification (88%–97%), and 100% free Play Money spins.',
    creator_fee: 'First-party Tier-2 Slot SDK template (3rd-party creators set custom price minus 20% royalty)',
    platform_meter: '$0.75 per 1,000 slot spins platform meter (free in Play Money)',
    highlights: Object.freeze([
      'Pure declarative JSON reel & paytable manifest — zero custom ledger code required',
      'Automated 100,000-spin Monte Carlo RTP & chip-conservation verification in CI',
      'Instant Play Money spins via POST /api/plugins/slots/emerald-orbit-slots/spin',
    ]),
  }),
  Object.freeze({
    id: 'rake-lab',
    slug: 'rake-lab',
    name: 'Rake Lab',
    category: 'tools',
    tier: 'community',
    creator_id: 'creator-dansidanutz',
    creator_name: 'DansiDanutz',
    status: 'available',
    play_money_free: true,
    play_path: '/rake-lab',
    summary: 'Interactive virtual-chip rake simulator for modeling percentage rake, caps, and no-flop/no-drop before launching cash tables.',
    creator_fee: 'Free open-source reference plugin (OpenPoker PR #224)',
    platform_meter: 'Zero cost — blueprint for community contributor PRs',
    highlights: Object.freeze([
      'Demonstrates the exact OpenPoker PR-to-Marketplace contributor flow',
      'Safe server-validated calculations with zero ledger side effects',
      'Clone OpenPoker to build your own plugin following this exact pattern',
    ]),
  }),
  ...CASINO_MARKETPLACE_PLUGINS.map(casinoOriginal),
]);

export function ecosystemSnapshot({ commerce = null, hiddenProducts = [] } = {}) {
  let offersByProduct = new Map();
  if (commerce && typeof commerce.listOfferAvailability === 'function') {
    for (const item of commerce.listOfferAvailability()) {
      offersByProduct.set(item.product_id, item);
    }
  }
  return {
    platform: {
      name: 'OpenPlayers.live',
      open_source_repo: 'OpenPoker4all/OpenPoker',
      license: 'AGPL-3.0-only',
      play_money_default: true,
    },
    tariffs: ECOSYSTEM_TARIFFS,
    founding_creators: FOUNDING_CREATORS.map((creator) => ({ ...creator, plugins: creator.plugins.filter((id) => !hiddenProducts.includes(id)) })),
    plugins: ECOSYSTEM_PLUGINS.map((plugin) => {
      const liveOffer = offersByProduct.get(plugin.id) || null;
      return {
        ...plugin,
        availability_state: liveOffer ? liveOffer.availability_state : 'active',
        paused_low_credits: liveOffer ? Boolean(liveOffer.paused_low_credits) : false,
      };
    }),
  };
}
