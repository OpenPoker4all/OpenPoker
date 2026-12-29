// GGPoker / PlayGG full tournament catalog, schema migrations, and descriptor mapping.
//
// Additive-only migrations and Play Money seeded events: zero impact on legacy
// tournaments, real-money wallets, Spin & Gold (PR #174), or showcase scheduler (PR #175).

import { ggBuyinSplit, ggPrizePool, resolvePhaseQualifiers } from './gg-tournament-rules.js';
import { oneStep } from './tournament-state.js';

const EXTRA_COLUMNS = [
  ['structure_type', "TEXT NOT NULL DEFAULT ''"],
  ['payout_curve', "TEXT NOT NULL DEFAULT ''"],
  ['reentry_max', 'INTEGER NOT NULL DEFAULT 0'],
  ['rebuy_max', 'INTEGER NOT NULL DEFAULT 0'],
  ['rebuy_until_level', 'INTEGER NOT NULL DEFAULT 0'],
  ['rebuy_cost', 'INTEGER NOT NULL DEFAULT 0'],
  ['rebuy_chips', 'INTEGER NOT NULL DEFAULT 0'],
  ['addon_cost', 'INTEGER NOT NULL DEFAULT 0'],
  ['addon_fee', 'INTEGER NOT NULL DEFAULT 0'],
  ['addon_chips', 'INTEGER NOT NULL DEFAULT 0'],
  ['n_stacks', 'INTEGER NOT NULL DEFAULT 1'],
  ['bounty_variant', "TEXT NOT NULL DEFAULT ''"],
  ['break_every_min', 'INTEGER NOT NULL DEFAULT 0'],
  ['break_len_min', 'INTEGER NOT NULL DEFAULT 0'],
  ['break_sync_min', 'INTEGER'],
  ['hand_for_hand', 'INTEGER NOT NULL DEFAULT 0'],
  ['featured_final_table', 'INTEGER NOT NULL DEFAULT 0'],
  ['fft_hands_per_level', 'INTEGER NOT NULL DEFAULT 10'],
  ['late_reg_itm_close', 'INTEGER NOT NULL DEFAULT 0'],
  ['unreg_cutoff_min', 'INTEGER NOT NULL DEFAULT 0'],
  ['bubble_protection', 'INTEGER NOT NULL DEFAULT 0'],
  ['early_bird_pct', 'INTEGER NOT NULL DEFAULT 0'],
  ['target_buyin', 'INTEGER NOT NULL DEFAULT 0'],
  ['satellite_auto_end', 'INTEGER NOT NULL DEFAULT 0'],
  ['phase_type', "TEXT NOT NULL DEFAULT ''"],
  ['phase_group', "TEXT NOT NULL DEFAULT ''"],
  ['day1_carry_mode', "TEXT NOT NULL DEFAULT 'best'"],
  ['day1_advance_pct', 'INTEGER NOT NULL DEFAULT 15'],
  ['time_limit_min', 'INTEGER NOT NULL DEFAULT 0'],
  ['survival_top_n', 'INTEGER NOT NULL DEFAULT 0'],
  ['seats_per_table', 'INTEGER NOT NULL DEFAULT 0'],
  ['final_table_seats', 'INTEGER NOT NULL DEFAULT 0'],
  ['brand_series', "TEXT NOT NULL DEFAULT ''"],
  ['extra_prize_pool', 'INTEGER NOT NULL DEFAULT 0'],
];

export function installGgTournamentSchema(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(tournaments)').all().map((c) => c.name));
  for (const [name, ddl] of EXTRA_COLUMNS) {
    if (!cols.has(name)) {
      db.exec(`ALTER TABLE tournaments ADD COLUMN ${name} ${ddl}`);
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS tournament_reentries (
      tournament_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      entries INTEGER NOT NULL DEFAULT 1,
      early_bird INTEGER NOT NULL DEFAULT 0,
      rebuys INTEGER NOT NULL DEFAULT 0,
      addon INTEGER NOT NULL DEFAULT 0,
      locked INTEGER NOT NULL DEFAULT 0,
      registered_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (tournament_id, user_id)
    );
    -- One row per rebuy/add-on decision (its idempotency key), free or paid, with the result the
    -- buyer was given: a retry or a second tab gets that result back instead of a new purchase.
    CREATE TABLE IF NOT EXISTS tourney_reload_receipts (
      user_id INTEGER NOT NULL,
      reference TEXT NOT NULL,
      result TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, reference)
    );
    CREATE TABLE IF NOT EXISTS tournament_phase_qualifiers (
      phase_group TEXT NOT NULL,
      source_tournament_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      nick TEXT NOT NULL,
      stack INTEGER NOT NULL,
      bounty INTEGER NOT NULL DEFAULT 0,
      qualified_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (phase_group, source_tournament_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS tournament_run_receipts (
      tournament_id TEXT NOT NULL,
      run TEXT NOT NULL,
      kind TEXT NOT NULL,
      amount INTEGER NOT NULL,
      PRIMARY KEY (tournament_id, run, kind)
    );
    CREATE TABLE IF NOT EXISTS tournament_phase_funding (
      phase_group TEXT NOT NULL,
      source_tournament_id TEXT NOT NULL,
      source_run TEXT NOT NULL,
      amount INTEGER NOT NULL,
      PRIMARY KEY (phase_group, source_tournament_id, source_run)
    );
  `);
  // Which final took a qualifier or a flight's funding (older databases lack the column).
  for (const table of ['tournament_phase_qualifiers', 'tournament_phase_funding']) {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((col) => col.name === 'claimed_by')) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN claimed_by TEXT`);
    }
  }
  // N-Stack: how many of their stacks the player chose to start with (older databases lack it).
  if (!db.prepare('PRAGMA table_info(tournament_reentries)').all().some((col) => col.name === 'start_stacks')) {
    db.exec('ALTER TABLE tournament_reentries ADD COLUMN start_stacks INTEGER NOT NULL DEFAULT 1');
  }
  if (!cols.has('registration_closed_at') && !db.prepare('PRAGMA table_info(tournaments)').all().some((c) => c.name === 'registration_closed_at')) {
    db.exec('ALTER TABLE tournaments ADD COLUMN registration_closed_at INTEGER NOT NULL DEFAULT 0');
  }
  // A house event repeats daily under the same ID. Yesterday's rebuy and add-on money, its
  // registration close and its per-player entry records must not carry into the new run:
  // the pool would grow every day and nobody could register after the first close.
  db.exec(`CREATE TRIGGER IF NOT EXISTS gg_tournament_new_run AFTER UPDATE OF status ON tournaments
    WHEN OLD.status IN ('completed','cancelled') AND NEW.status IN ('registering','running')
    BEGIN
      UPDATE tournaments SET extra_prize_pool=0, registration_closed_at=0 WHERE id=NEW.id;
      DELETE FROM tournament_reentries WHERE tournament_id=NEW.id;
    END`);
}

function nextSlotIso(offsetMinutes) {
  const base = Math.ceil(Date.now() / (15 * 60_000)) * (15 * 60_000);
  return new Date(base + offsetMinutes * 60_000).toISOString();
}

/**
 * Full GGPoker / PlayGG tournament catalog (Play Money events).
 * Every major format in research/ggpoker-tournament-rules.md is represented and playable.
 */
export function buildGgCatalogTemplates() {
  return [
    {
      id: 'gg-daily-guarantees-nlh',
      name: 'Daily Guarantees · NLH Re-Entry',
      game: 'holdem', format: 'NLH', mode: 'STANDARD',
      buyin: 1000, fee: 80, bounty: 0, gtd: 25000,
      start_at: nextSlotIso(15), max_players: 144, starting_stack: 10000, blind_speed: 10, late_reg: 60,
      structure_type: 'regular', payout_curve: 'gg', reentry_max: -1,
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      hand_for_hand: 1, late_reg_itm_close: 1, unreg_cutoff_min: 2, bubble_protection: 1, early_bird_pct: 10,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'daily_guarantees', play_money: 1,
    },
    {
      id: 'gg-bounty-hunters-pko',
      name: 'Bounty Hunters · NLH Progressive KO',
      game: 'holdem', format: 'NLH', mode: 'BOUNTY',
      buyin: 1000, fee: 80, bounty: 500, gtd: 30000,
      start_at: nextSlotIso(30), max_players: 144, starting_stack: 10000, blind_speed: 8, late_reg: 60,
      structure_type: 'regular', payout_curve: 'gg', reentry_max: 3, bounty_variant: 'pko',
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      hand_for_hand: 1, late_reg_itm_close: 1, unreg_cutoff_min: 2, bubble_protection: 1,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'bounty_hunters', play_money: 1,
    },
    {
      id: 'gg-ocean-ko-nlh',
      name: 'Ocean KO · Multiplier Bounty Turbo',
      game: 'holdem', format: 'NLH', mode: 'BOUNTY',
      buyin: 1000, fee: 80, bounty: 500, gtd: 20000,
      start_at: nextSlotIso(45), max_players: 144, starting_stack: 10000, blind_speed: 5, late_reg: 45,
      structure_type: 'turbo', payout_curve: 'gg', reentry_max: 2, bounty_variant: 'ocean_ko',
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      hand_for_hand: 1, late_reg_itm_close: 1, unreg_cutoff_min: 2, bubble_protection: 1,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'ocean_ko', play_money: 1,
    },
    {
      id: 'gg-mystery-bounty-main',
      name: 'Mystery Bounty Main Event · ITM Envelopes',
      game: 'holdem', format: 'NLH', mode: 'MYSTERY',
      buyin: 2000, fee: 160, bounty: 1000, gtd: 100000,
      start_at: nextSlotIso(60), max_players: 144, starting_stack: 20000, blind_speed: 10, late_reg: 90,
      structure_type: 'regular', payout_curve: 'gg', reentry_max: 3,
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      hand_for_hand: 1, featured_final_table: 1, fft_hands_per_level: 10, late_reg_itm_close: 1, unreg_cutoff_min: 2,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'mystery_bounty', play_money: 1,
    },
    {
      id: 'gg-phoenix-rebuy',
      name: 'Phoenix Rebuy & Add-On · NLH',
      game: 'holdem', format: 'NLH', mode: 'STANDARD',
      buyin: 500, fee: 50, bounty: 0, gtd: 15000,
      start_at: nextSlotIso(20), max_players: 144, starting_stack: 10000, blind_speed: 8, late_reg: 48,
      structure_type: 'regular', payout_curve: 'gg',
      rebuy_max: -1, rebuy_until_level: 6, rebuy_cost: 500, rebuy_chips: 10000,
      addon_cost: 500, addon_fee: 50, addon_chips: 20000,
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      hand_for_hand: 1, unreg_cutoff_min: 2,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'phoenix_rebuy', play_money: 1,
    },
    {
      id: 'gg-nstack-3',
      name: '3-Stack Hold\'em · N-Stack Championship',
      game: 'holdem', format: 'NLH', mode: 'STANDARD',
      buyin: 1500, fee: 120, bounty: 0, gtd: 30000,
      start_at: nextSlotIso(35), max_players: 144, starting_stack: 10000, blind_speed: 8, late_reg: 60,
      structure_type: 'regular', payout_curve: 'gg', n_stacks: 3, reentry_max: 0,
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      hand_for_hand: 1, unreg_cutoff_min: 2,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'n_stack', play_money: 1,
    },
    {
      id: 'gg-masters-freezeout',
      name: 'OpenPlayers Masters Freezeout · Featured Final Table',
      game: 'holdem', format: 'NLH', mode: 'STANDARD',
      buyin: 2500, fee: 200, bounty: 0, gtd: 75000,
      start_at: nextSlotIso(75), max_players: 144, starting_stack: 20000, blind_speed: 12, late_reg: 90,
      structure_type: 'slow', payout_curve: 'gg', reentry_max: 0,
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      hand_for_hand: 1, featured_final_table: 1, fft_hands_per_level: 10,
      late_reg_itm_close: 1, unreg_cutoff_min: 2, bubble_protection: 1, early_bird_pct: 10,
      seats_per_table: 9, final_table_seats: 9, brand_series: 'ggmasters', play_money: 1,
    },
    {
      id: 'gg-omaholic-plo-pko',
      name: 'Omaholic PLO Bounty · Progressive KO',
      game: 'omaha', format: 'PLO', mode: 'BOUNTY',
      buyin: 1000, fee: 80, bounty: 500, gtd: 20000,
      start_at: nextSlotIso(40), max_players: 144, starting_stack: 10000, blind_speed: 8, late_reg: 60,
      structure_type: 'regular', payout_curve: 'gg', reentry_max: 2, bounty_variant: 'pko',
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      hand_for_hand: 1, bubble_protection: 1,
      seats_per_table: 6, final_table_seats: 6, brand_series: 'omaholic', play_money: 1,
    },
    {
      id: 'gg-shootout-6max',
      name: '6-Max Shootout Championship',
      game: 'holdem', format: 'NLH', mode: 'SHOOTOUT',
      buyin: 1000, fee: 80, bounty: 0, gtd: 18000,
      start_at: nextSlotIso(50), max_players: 36, starting_stack: 10000, blind_speed: 6, late_reg: 0,
      structure_type: 'turbo', payout_curve: 'gg', reentry_max: 0,
      seats_per_table: 6, final_table_seats: 6, brand_series: 'shootout', play_money: 1,
    },
    {
      id: 'gg-daily-flipout',
      name: 'Daily Hyper Flipout · All-In Every Hand',
      game: 'holdem', format: 'NLH', mode: 'FLIPOUT',
      buyin: 200, fee: 0, bounty: 0, gtd: 10000,
      start_at: nextSlotIso(10), max_players: 144, starting_stack: 2000, blind_speed: 3, late_reg: 0,
      structure_type: 'hyper', payout_curve: 'gg', reentry_max: 0,
      seats_per_table: 9, final_table_seats: 9, brand_series: 'flipout', play_money: 1,
    },
    {
      id: 'gg-weekender-day1a',
      name: 'The Weekender · Day 1 Flight A',
      game: 'holdem', format: 'NLH', mode: 'STANDARD',
      buyin: 1000, fee: 80, bounty: 0, gtd: 50000,
      start_at: nextSlotIso(55), max_players: 144, starting_stack: 25000, blind_speed: 10, late_reg: 90,
      structure_type: 'regular', payout_curve: 'gg', reentry_max: 3,
      phase_type: 'day1', phase_group: 'weekender-2026', day1_carry_mode: 'best', day1_advance_pct: 15,
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'weekender', play_money: 1,
    },
    {
      id: 'gg-weekender-final',
      name: 'The Weekender · Day 2 Final Phase',
      game: 'holdem', format: 'NLH', mode: 'STANDARD',
      buyin: 0, fee: 0, bounty: 0, gtd: 50000,
      start_at: nextSlotIso(48 * 60), max_players: 144, starting_stack: 25000, blind_speed: 12, late_reg: 0,
      structure_type: 'regular', payout_curve: 'gg', reentry_max: 0,
      phase_type: 'final', phase_group: 'weekender-2026', day1_carry_mode: 'best',
      featured_final_table: 1, fft_hands_per_level: 10, hand_for_hand: 1,
      break_every_min: 60, break_len_min: 5, break_sync_min: 55,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'weekender', play_money: 1,
    },
    {
      id: 'gg-step1-aof-shootout',
      name: 'Step 1 · AoF Sit&Go Shootout',
      game: 'aof', format: 'NLH', mode: 'SATELLITE',
      // The step ladder: Step 1 wins a seat in the Masters Multi-Seat Satellite, which wins a
      // Masters seat. The ticket is bound to that event so a winner is registered for it; a
      // ticket with no target event could not be used for anything.
      buyin: 100, fee: 10, bounty: 0, gtd: 0, ticket: 'Masters Multi-Seat Satellite',
      target_tournament_id: 'gg-multi-seat-sat',
      start_at: nextSlotIso(12), max_players: 16, starting_stack: 80, blind_speed: 1, late_reg: 0,
      structure_type: 'aof_step', payout_curve: 'gg', n_stacks: 3, target_buyin: 250, satellite_auto_end: 1,
      seats_per_table: 4, final_table_seats: 4, brand_series: 'step_satellite', play_money: 1,
    },
    {
      id: 'gg-multi-seat-sat',
      name: 'Masters Multi-Seat Satellite · 3 Seats GTD',
      game: 'holdem', format: 'NLH', mode: 'SATELLITE',
      buyin: 250, fee: 20, bounty: 0, gtd: 7500, ticket: 'OpenPlayers Masters Freezeout',
      target_tournament_id: 'gg-masters-freezeout', target_buyin: 2500, satellite_auto_end: 1,
      start_at: nextSlotIso(25), max_players: 144, starting_stack: 10000, blind_speed: 5, late_reg: 30,
      structure_type: 'turbo', payout_curve: 'gg', reentry_max: 2,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'step_satellite', play_money: 1,
    },
    {
      id: 'gg-survival-bounty',
      name: 'Time-Limited Survival Bounty · 30 Min Cutoff',
      game: 'holdem', format: 'NLH', mode: 'BOUNTY',
      buyin: 1000, fee: 80, bounty: 500, gtd: 15000,
      start_at: nextSlotIso(65), max_players: 72, starting_stack: 10000, blind_speed: 5, late_reg: 15,
      structure_type: 'turbo', payout_curve: 'gg', bounty_variant: 'pko',
      time_limit_min: 30, survival_top_n: 9,
      seats_per_table: 8, final_table_seats: 9, brand_series: 'bounty_hunters', play_money: 1,
    },
  ];
}

export function seedGgTournaments(db) {
  installGgTournamentSchema(db);
  const templates = buildGgCatalogTemplates();
  const cols = [
    'id', 'name', 'game', 'format', 'mode', 'buyin', 'fee', 'bounty', 'gtd', 'start_at',
    'max_players', 'starting_stack', 'blind_speed', 'late_reg', 'ticket', 'target_tournament_id',
    'play_money', 'structure_type', 'payout_curve', 'reentry_max',
    'rebuy_max', 'rebuy_until_level', 'rebuy_cost', 'rebuy_chips',
    'addon_cost', 'addon_fee', 'addon_chips', 'n_stacks', 'bounty_variant',
    'break_every_min', 'break_len_min', 'break_sync_min',
    'hand_for_hand', 'featured_final_table', 'fft_hands_per_level',
    'late_reg_itm_close', 'unreg_cutoff_min', 'bubble_protection', 'early_bird_pct',
    'target_buyin', 'satellite_auto_end', 'phase_type', 'phase_group', 'day1_carry_mode', 'day1_advance_pct',
    'time_limit_min', 'survival_top_n', 'seats_per_table', 'final_table_seats', 'brand_series',
  ];
  let inserted = 0;
  for (const row of templates) {
    const present = cols.filter((c) => row[c] !== undefined);
    const stmt = db.prepare(`INSERT OR IGNORE INTO tournaments (${present.join(',')}) VALUES (${present.map(() => '?').join(',')})`);
    const res = stmt.run(...present.map((c) => row[c]));
    inserted += Number(res.changes || 0);
  }
  return inserted;
}

/**
 * Compute descriptor fields for a GGPoker-configured tournament row.
 * Returns empty object for legacy tournaments so existing behavior is 100% preserved.
 */
export function ggTournamentDescriptorPatch(t = {}) {
  if (!t) return {};
  const isGg = !!(t.payout_curve === 'gg' || t.structure_type || t.reentry_max || t.rebuy_max
    || t.addon_chips || (Number(t.n_stacks) || 1) > 1 || t.bounty_variant || t.break_every_min
    || t.hand_for_hand || t.featured_final_table || t.late_reg_itm_close || t.target_buyin
    || t.satellite_auto_end || t.phase_type || t.time_limit_min || t.mode === 'SHOOTOUT' || t.mode === 'FLIPOUT');
  if (!isGg) return {};

  const startMs = Date.parse(t.start_at || '') || Date.now();
  const lateEnd = Number(t.registration_closed_at) || (startMs + (Number(t.late_reg) || 0) * 60_000);
  const split = ggBuyinSplit(t);
  const patch = {
    randomSeat: true,
    startingStack: Number(t.starting_stack) || 10_000,
    registrationClosesAt: lateEnd,
  };
  if (t.payout_curve === 'gg') {
    patch.payoutCurve = 'gg';
    patch.deferPayoutsDuringLateReg = !!t.late_reg_itm_close;
    patch.prizePool = ggPrizePool(t);
  }
  if (t.structure_type) {
    patch.ggStructure = t.structure_type;
    patch.anteMode = t.structure_type === 'aof_step' ? 'none' : 'bb';
    if (t.structure_type === 'aof_step') {
      patch.aofTournament = true;
      patch.levelEveryHands = 1;
    }
  }
  if (t.bounty_variant === 'pko' || t.bounty_variant === 'ocean_ko') {
    patch.progressiveBounty = true;
    patch.bountyVariant = t.bounty_variant;
    patch.bounty = split.bountyShare || Number(t.bounty) || 0;
  } else if (t.bounty_variant === 'itm_only') {
    patch.bountyVariant = 'itm_only';
    patch.bounty = split.bountyShare || Number(t.bounty) || 0;
  }
  if (t.mode === 'MYSTERY' && t.payout_curve === 'gg') {
    patch.mysteryFunded = true;
    patch.bounty = split.bountyShare || Number(t.bounty) || 0;
  }
  if (t.reentry_max) patch.reentryMax = Number(t.reentry_max);
  if (t.rebuy_max) {
    patch.rebuyMax = Number(t.rebuy_max);
    patch.rebuyUntilLevel = Number(t.rebuy_until_level) || 6;
    patch.rebuyCost = Number(t.rebuy_cost) || Number(t.buyin) || 0;
    patch.rebuyChips = Number(t.rebuy_chips) || Number(t.starting_stack) || 10_000;
    patch.rebuyOpen = true;
  }
  if (t.addon_chips > 0) {
    // The purchase charges addon_cost + addon_fee with an explicit zero kept, so the quote does too.
    patch.addonCost = Number(t.addon_cost) || 0;
    patch.addonFee = Number(t.addon_fee) || 0;
    patch.addonChips = Number(t.addon_chips);
  }
  if ((Number(t.n_stacks) || 1) > 1) patch.nStacks = Number(t.n_stacks);
  if (t.break_every_min > 0 && t.break_len_min > 0) {
    patch.break_every_min = Number(t.break_every_min);
    patch.break_len_min = Number(t.break_len_min);
    if (t.break_sync_min != null) patch.break_sync_min = Number(t.break_sync_min);
  }
  if (t.hand_for_hand) patch.handForHandEnabled = true;
  if (t.featured_final_table) {
    patch.featuredFinalTable = true;
    patch.fftHandsPerLevel = Number(t.fft_hands_per_level) || 10;
    patch.fftSeatPickEnabled = true;
  }
  if (t.late_reg_itm_close) patch.lateRegItmClose = true;
  if (t.target_buyin > 0) patch.targetBuyin = Number(t.target_buyin);
  if (t.satellite_auto_end) patch.satelliteAutoEnd = true;
  if (t.final_table_seats > 0) patch.finalTableSeats = Number(t.final_table_seats);
  if (t.time_limit_min > 0) {
    patch.timeLimitEndsAt = startMs + Number(t.time_limit_min) * 60_000;
    patch.survivalTopN = Number(t.survival_top_n) || 9;
  }
  if (t.phase_type) {
    patch.phaseType = t.phase_type;
    patch.phaseGroup = t.phase_group || '';
    patch.day1CarryMode = t.day1_carry_mode || 'best';
    patch.day1AdvancePct = Number(t.day1_advance_pct) || 15;
  }
  return patch;
}

export function getReentryRecord(db, tournamentId, userId) {
  return db.prepare('SELECT * FROM tournament_reentries WHERE tournament_id=? AND user_id=?').get(tournamentId, userId) || null;
}

/**
 * N-Stack: the number of stacks a player asks to start with. Nothing asked means one stack.
 * Returns null for anything that is not a whole number from 1 to the event's stack count.
 */
export function parseStartStacks(value, nStacks) {
  if (value === undefined) return 1;
  const max = Math.max(1, Math.floor(Number(nStacks) || 1));
  return Number.isInteger(value) && value >= 1 && value <= max ? value : null;
}

export function upsertReentryRecord(db, tournamentId, userId, { earlyBird = false, locked = false, startStacks = 1, now = Date.now() } = {}) {
  db.prepare(`
    INSERT INTO tournament_reentries (tournament_id, user_id, entries, early_bird, locked, registered_at, start_stacks)
    VALUES (?, ?, 1, ?, ?, ?, ?)
    ON CONFLICT(tournament_id, user_id) DO UPDATE SET
      entries = entries + 1,
      early_bird = MAX(early_bird, excluded.early_bird),
      locked = MAX(locked, excluded.locked),
      start_stacks = excluded.start_stacks
  `).run(tournamentId, userId, earlyBird ? 1 : 0, locked ? 1 : 0, now, startStacks);
  return getReentryRecord(db, tournamentId, userId);
}

/**
 * A flight repeats under one ID. With its run in the key, qualifying from it again on a later
 * day is a row of its own and never changes one a running final has already taken.
 */
export function recordPhaseQualifier(db, { phaseGroup, sourceTournamentId, sourceRun = '', userId, nick, stack, bounty = 0 }) {
  const source = sourceRun ? `${sourceTournamentId}@${sourceRun}` : sourceTournamentId;
  db.prepare(`
    INSERT INTO tournament_phase_qualifiers (phase_group, source_tournament_id, user_id, nick, stack, bounty)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(phase_group, source_tournament_id, user_id) DO UPDATE SET
      stack = MAX(stack, excluded.stack),
      bounty = MAX(bounty, excluded.bounty),
      nick = excluded.nick
  `).run(phaseGroup, source, userId, nick, Math.max(0, Math.floor(stack)), Math.max(0, Math.floor(bounty)));
}

/** One run of a final: the event and its start. A recurring final has a new key each time. */
export function phaseRunKey(final) {
  return `${final.id}:${final.start_at || ''}${final.award_run ? `#${final.award_run}` : ''}`;
}

/**
 * A final that starts takes every qualifier and all the funding waiting for its phase group.
 * What Day 1 flights record after that is not marked and waits for the next final; before this,
 * a final that ended deleted it all, losing those players' seats and the money they had paid.
 */
export function claimPhaseEntries(db, phaseGroup, runKey) {
  for (const table of ['tournament_phase_qualifiers', 'tournament_phase_funding']) {
    db.prepare(`UPDATE ${table} SET claimed_by=? WHERE phase_group=? AND claimed_by IS NULL`).run(runKey, phaseGroup);
  }
}

/** A final that has ended clears what it took, and only that. */
export function releasePhaseEntries(db, phaseGroup, runKey) {
  for (const table of ['tournament_phase_qualifiers', 'tournament_phase_funding']) {
    db.prepare(`DELETE FROM ${table} WHERE phase_group=? AND claimed_by=?`).run(phaseGroup, runKey);
  }
}

/**
 * Prize money a Day 1 flight collected, held for its Final Phase. Keyed by the flight's run, so
 * recording the same conclusion twice (a restart) cannot fund the final twice.
 */
export function recordPhaseFunding(db, { phaseGroup, sourceTournamentId, sourceRun, amount }) {
  db.prepare(`INSERT INTO tournament_phase_funding (phase_group, source_tournament_id, source_run, amount)
    VALUES (?, ?, ?, ?) ON CONFLICT(phase_group, source_tournament_id, source_run) DO UPDATE SET amount = excluded.amount`)
    .run(phaseGroup, sourceTournamentId, String(sourceRun || ''), Math.max(0, Math.floor(Number(amount) || 0)));
}

/**
 * What the Day 1 flights of a phase group have collected: with a final's run key, the money that
 * final took when it started; without one, the money still waiting for the next final.
 */
export function phaseFundingTotal(db, phaseGroup, runKey = null) {
  const row = runKey
    ? db.prepare('SELECT COALESCE(SUM(amount), 0) n FROM tournament_phase_funding WHERE phase_group=? AND claimed_by=?').get(phaseGroup, runKey)
    : db.prepare('SELECT COALESCE(SUM(amount), 0) n FROM tournament_phase_funding WHERE phase_group=? AND claimed_by IS NULL').get(phaseGroup);
  return Number(row?.n) || 0;
}

/** The qualifiers a final took (with its run key), or those still waiting for the next final. */
export function loadResolvedPhaseQualifiers(db, phaseGroup, carryMode = 'best', runKey = null) {
  const rows = runKey
    ? db.prepare('SELECT * FROM tournament_phase_qualifiers WHERE phase_group=? AND claimed_by=?').all(phaseGroup, runKey)
    : db.prepare('SELECT * FROM tournament_phase_qualifiers WHERE phase_group=? AND claimed_by IS NULL').all(phaseGroup);
  return resolvePhaseQualifiers(rows, carryMode);
}

export function countUserLiveTournamentSeats(rooms, liveTables, userId) {
  let count = 0;
  for (const room of rooms.values()) {
    if (room?.tableOf?.(userId)) count += 1;
  }
  for (const entry of liveTables.values()) {
    const t = entry?.table;
    if (t?.spin && t.seatOf(userId)) count += 1;
  }
  return count;
}

/**
 * Money that joins an event's prize pool once in a run, such as the bounties of the players a
 * Survival cutoff removes. The receipt and the pool change are one step, and a second call for
 * the same run and kind adds nothing: a room restored from before the cutoff takes the cutoff
 * again, and without the receipt the same bounties were added to the pool twice.
 * Returns true when the money was added by this call.
 */
export function addToPoolOnce(db, { tournamentId, run = '', kind, amount }) {
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  return oneStep(db, () => {
    const first = db.prepare('INSERT OR IGNORE INTO tournament_run_receipts (tournament_id, run, kind, amount) VALUES (?, ?, ?, ?)')
      .run(tournamentId, String(run || ''), kind, add).changes > 0;
    if (first && add > 0) db.prepare('UPDATE tournaments SET extra_prize_pool = COALESCE(extra_prize_pool, 0) + ? WHERE id = ?').run(add, tournamentId);
    return first;
  });
}

/** Records an amount once for a key of one run. Returns true when this call recorded it. */
export function recordRunReceipt(db, { tournamentId, run = '', kind, amount }) {
  return db.prepare('INSERT OR IGNORE INTO tournament_run_receipts (tournament_id, run, kind, amount) VALUES (?, ?, ?, ?)')
    .run(tournamentId, String(run || ''), kind, Math.max(0, Math.floor(Number(amount) || 0))).changes > 0;
}

/** The amount recorded for a key of one run, or null when there is none. */
export function runReceiptAmount(db, { tournamentId, run = '', kind }) {
  const row = db.prepare('SELECT amount FROM tournament_run_receipts WHERE tournament_id=? AND run=? AND kind=?').get(tournamentId, String(run || ''), kind);
  return row ? Number(row.amount) : null;
}

/**
 * Adds `amount` to the pool once per run (addToPoolOnce) and reports the pool and how much it
 * really grew: a guarantee can absorb part of the money. The growth and the number of places it
 * is shared between are saved with the receipt. A room restored from before the addition already
 * sees the larger pool, and working the growth out from the pool it sees gave none; it is told
 * the saved figures instead, the ones any prize already paid was worked out with.
 */
export function rollIntoPoolOnce(db, { tournamentId, run = '', kind, amount, places = 0, poolOf }) {
  const saved = (part) => runReceiptAmount(db, { tournamentId, run, kind: `${kind}:${part}` });
  return oneStep(db, () => {
    const before = poolOf();
    const first = addToPoolOnce(db, { tournamentId, run, kind, amount });
    const pool = poolOf();
    if (first) {
      recordRunReceipt(db, { tournamentId, run, kind: `${kind}:growth`, amount: Math.max(0, pool - before) });
      recordRunReceipt(db, { tournamentId, run, kind: `${kind}:places`, amount: places });
    }
    return { pool, grewBy: saved('growth') ?? 0, places: saved('places') ?? Math.max(0, Math.floor(Number(places) || 0)) };
  });
}
