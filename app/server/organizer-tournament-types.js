// Organizer builder: the core tournament types an organizer can host, mapped onto the same GG
// columns our seeded GG events use, so ggTournamentDescriptorPatch() runs them on the GG
// engine (payout curve, structures, breaks, hand-for-hand, late-registration close, reloads,
// progressive bounties and funded Mystery envelopes).

import { MAX_TOURNAMENT_LEVEL } from './tournament-blinds.js';
import { MAX_TOURNAMENT_PLAYERS } from './tournament-capacity.js';

const CASH_CHIP_RELOADS = 'Cash Chip tournaments do not support re-entry, rebuys or add-ons yet.';
const CASH_CHIP_SATELLITE = 'Cash Chip satellites are not available yet: a won seat needs funding rules first.';
const CASH_CHIP_NSTACK = 'Cash Chip N-Stack tournaments are not available yet.';
const CASH_CHIP_SHOOTOUT = 'Cash Chip shootouts are not available yet.';
const CASH_CHIP_AOF = 'Cash Chip All-in or Fold tournaments are not available yet.';
const CASH_CHIP_KNOCKOUT = 'Cash Chip knockout tournaments are not available yet.';
const CASH_CHIP_FLIPOUT = 'Cash Chip Flipout tournaments are not available yet.';
/** GG's All-in or Fold start: 8 big blinds at the AoF ladder's first level (5/10). */
const AOF_STARTING_STACK = 80;
/** GG's N-Stack events give three stacks; organizers may choose 2 to 5. */
const DEFAULT_N_STACKS = 3;
const MAX_N_STACKS = 5;
const MAX_RELOADS = 1000;
const DEFAULT_LATE_REG_MIN = 90;
const REENTRY_NEEDS_LATE_REG = 'Re-entries close with late registration: give it at least 1 minute, or turn re-entry off.';
const SPEEDS = new Set(['regular', 'turbo', 'hyper', 'slow']);
const CARRY_MODES = new Set(['best', 'combine']);
const MIN_ADVANCE_PCT = 5;
/** GG time-limited events: the types that can take a cutoff, and its bounds. */
const TIME_LIMIT_TYPES = new Set(['freezeout', 'reentry', 'pko']);
const MIN_TIME_LIMIT_MIN = 10;
const MAX_TIME_LIMIT_MIN = 240;
/** GG's time-limited events keep one final table; organizers may choose 2 to 100 survivors. */
const DEFAULT_SURVIVORS = 9;
const MIN_SURVIVORS = 2;
const MAX_SURVIVORS = 100;
/** GG Early Bird: players who register before the start get bonus starting chips (GG's own events give 10%). */
const EARLY_BIRD_TYPES = new Set(['freezeout', 'reentry', 'rebuy_addon', 'pko', 'knockout', 'mystery', 'satellite']);
const MAX_EARLY_BIRD_PCT = 50;
/** GG Featured Final Table: the types that play down to an ordinary final table, and the hand-count level bounds. */
const FFT_TYPES = new Set(['freezeout', 'reentry', 'rebuy_addon', 'pko', 'knockout', 'mystery', 'nstack']);
const DEFAULT_FFT_HANDS_PER_LEVEL = 10;
const MIN_FFT_HANDS_PER_LEVEL = 5;
const MAX_FFT_HANDS_PER_LEVEL = 30;
const MAX_ADVANCE_PCT = 50;

/** The six core types, N-Stack, Shootout, All-in or Fold and Flipout, in the order the builder lists them. */
export const ORGANIZER_TOURNAMENT_TYPES = Object.freeze({
  freezeout: Object.freeze({ label: 'Freezeout', mode: 'STANDARD', reloads: false }),
  reentry: Object.freeze({ label: 'Re-entry', mode: 'STANDARD', reloads: true }),
  rebuy_addon: Object.freeze({ label: 'Rebuy + Add-on', mode: 'STANDARD', reloads: true }),
  pko: Object.freeze({ label: 'Bounty (PKO)', mode: 'BOUNTY', reloads: false }),
  knockout: Object.freeze({ label: 'Knockout', mode: 'BOUNTY', reloads: false }),
  mystery: Object.freeze({ label: 'Mystery Bounty', mode: 'MYSTERY', reloads: false }),
  satellite: Object.freeze({ label: 'Satellite', mode: 'SATELLITE', reloads: false }),
  nstack: Object.freeze({ label: 'N-Stack', mode: 'STANDARD', reloads: false }),
  shootout: Object.freeze({ label: 'Shootout', mode: 'SHOOTOUT', reloads: false }),
  aof: Object.freeze({ label: 'All-in or Fold', mode: 'STANDARD', reloads: false }),
  flipout: Object.freeze({ label: 'Flipout', mode: 'FLIPOUT', reloads: false }),
});

const bad = (message) => Object.assign(new Error(message), { status: 400 });
/** The largest rebuy or add-on price, fee or chip count the table engine accepts (see reloadRules). */
const MAX_RELOAD_AMOUNT = 9_000_000_000;
/** A whole, non-negative rebuy/add-on amount within the engine's bounds, or a 400 naming the field. */
function reloadAmount(value, label) {
  const amount = Math.round(Number(value) || 0);
  if (amount < 0 || amount > MAX_RELOAD_AMOUNT) throw bad(`${label} must be between 0 and ${MAX_RELOAD_AMOUNT.toLocaleString('en-US')}.`);
  return amount;
}

/** Which types an economy supports, with the reason when it does not. */
export function organizerTypeSupport(economy) {
  const chips = economy !== 'play_money';
  return Object.fromEntries(Object.keys(ORGANIZER_TOURNAMENT_TYPES).map((type) => {
    if (chips && type === 'satellite') return [type, { supported: false, reason: CASH_CHIP_SATELLITE }];
    if (chips && type === 'reentry') return [type, { supported: false, reason: 'Re-entry ticket registration is not enabled on Cash Chip tournaments yet; use Rebuy/Add-on.' }];
    if (chips && type === 'nstack') return [type, { supported: false, reason: CASH_CHIP_NSTACK }];
    if (chips && type === 'shootout') return [type, { supported: false, reason: CASH_CHIP_SHOOTOUT }];
    if (chips && type === 'aof') return [type, { supported: false, reason: CASH_CHIP_AOF }];
    if (chips && type === 'knockout') return [type, { supported: false, reason: CASH_CHIP_KNOCKOUT }];
    if (chips && type === 'flipout') return [type, { supported: false, reason: CASH_CHIP_FLIPOUT }];
    return [type, { supported: true, reason: '' }];
  }));
}

function wholeNumber(value, name, { min = 0, max = MAX_RELOADS, unlimited = false } = {}) {
  if (unlimited && (value === -1 || value === 'unlimited')) return -1;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw bad(`Choose a whole number of ${name} from ${min} to ${max}${unlimited ? ', or unlimited' : ''}.`);
  return n;
}

function optionalReentries(input, economy) {
  if (input.reentry_max === undefined || input.reentry_max === 0) return 0;
  if (economy === 'organizer') throw bad('Re-entry is not enabled on Cash Chip tournaments yet; use Rebuy/Add-on.');
  return wholeNumber(input.reentry_max, 're-entries', { min: 0, unlimited: true });
}

function bountyWithinBuyin(input, buyin) {
  const bounty = Number(input.bounty);
  if (!Number.isSafeInteger(bounty) || bounty <= 0 || bounty >= buyin) throw bad('The bounty must be a whole amount above 0 and less than the buy-in.');
  return bounty;
}

/** Re-entries are offered only while late registration is open, so a limit with no late registration is a freezeout. */
function withReentries(max, input) {
  const lateReg = input.late_reg === undefined ? DEFAULT_LATE_REG_MIN : Math.round(Number(input.late_reg) || 0);
  if (max !== 0 && lateReg <= 0) throw bad(REENTRY_NEEDS_LATE_REG);
  return max;
}

/** A satellite's buy-ins must fund its seat: a paid buy-in, and room for enough entries (see minimumField). */
function satelliteFunding(input, buyin, seat, reentries) {
  if (buyin <= 0) throw bad('A satellite needs a buy-in above 0: the buy-ins pay for the seat.');
  // Re-entries add entries beyond one per player, so only a freezeout satellite is capped by players.
  if (reentries !== 0) return;
  const needed = Math.max(2, Math.ceil(seat / buyin));
  const cap = Number(input.max_players ?? MAX_TOURNAMENT_PLAYERS);
  if (needed > cap) throw bad(`One seat needs ${needed} entries at this buy-in, more than the ${cap}-player limit. Raise the buy-in or the limit.`);
}

/** The games an organizer event can deal (tournamentGame reads `format`; `game` keeps the legacy column in step). */
const ORGANIZER_GAMES = Object.freeze({ NLH: 'holdem', PLO: 'omaha', 'PLO-5': 'omaha5', 'PLO-6': 'omaha6', 'Short Deck': 'shortdeck' });
// Six hole cards each leave one 52-card deck enough for at most 7 players, so PLO-6 runs 6-max.
const PLO6_TABLE_SIZE = 6;

function gameColumns(input, type) {
  const format = input.format === undefined || input.format === null || input.format === '' ? 'NLH' : String(input.format);
  if (!Object.hasOwn(ORGANIZER_GAMES, format)) throw bad("Choose Hold'em, PLO, PLO-5, PLO-6 or Short Deck.");
  if (type === 'aof' && format !== 'NLH') throw bad("All-in or Fold is Hold'em only.");
  if (type === 'flipout' && format !== 'NLH') throw bad("Flipout is Hold'em only.");
  if (format === 'PLO-6' && Number(input.table_size) !== PLO6_TABLE_SIZE) throw bad('PLO-6 tables are 6-max: one deck has enough cards for at most 7 players.');
  return { format, game: ORGANIZER_GAMES[format] };
}

/**
 * GG time-limited play: when the clock runs out, everyone outside the top `survival_top_n` stacks
 * is eliminated and their bounties roll into the prize pool (tournament-room: the survival cutoff).
 * No columns when `time_limit_min` is absent or 0.
 */
function timeLimitColumns(input, type, economy) {
  if (input.time_limit_min === undefined || input.time_limit_min === null || Number(input.time_limit_min) === 0) return {};
  if (economy !== 'play_money') throw bad('Cash Chip time-limited tournaments are not available yet.');
  if (!TIME_LIMIT_TYPES.has(type)) throw bad('A time limit is available for Freezeout, Re-entry and PKO events.');
  const minutes = wholeNumber(input.time_limit_min, 'time-limit minutes', { min: MIN_TIME_LIMIT_MIN, max: MAX_TIME_LIMIT_MIN });
  const lateReg = input.late_reg === undefined ? DEFAULT_LATE_REG_MIN : Math.round(Number(input.late_reg) || 0);
  if (lateReg >= minutes) throw bad(`Late registration must close before the time limit: make it shorter than ${minutes} minutes.`);
  const survivors = wholeNumber(input.survival_top_n ?? DEFAULT_SURVIVORS, 'survivors', { min: MIN_SURVIVORS, max: MAX_SURVIVORS });
  const cap = Number(input.max_players ?? MAX_TOURNAMENT_PLAYERS);
  if (survivors >= cap) throw bad(`Survivors must be fewer than the ${cap}-player limit.`);
  return { time_limit_min: minutes, survival_top_n: survivors };
}

/**
 * GG Early Bird: everyone registered before the start begins with `early_bird_pct` percent more
 * chips (index.js: withEarlyBirdChips). Chips only: no money moves. No columns when absent or 0.
 */
function earlyBirdColumns(input, type, economy) {
  if (input.early_bird_pct === undefined || input.early_bird_pct === null || Number(input.early_bird_pct) === 0) return {};
  if (economy !== 'play_money') throw bad('Cash Chip Early Bird bonuses are not available yet.');
  if (!EARLY_BIRD_TYPES.has(type)) throw bad('An Early Bird bonus is not available for N-Stack, Shootout, All-in or Fold or Flipout events.');
  return { early_bird_pct: wholeNumber(input.early_bird_pct, 'Early Bird percent', { min: 1, max: MAX_EARLY_BIRD_PCT }) };
}

/**
 * GG Featured Final Table: when the field reaches one table, blinds roll back to a 40-100 big blind
 * average, levels go up every `fft_hands_per_level` hands, finalists pick their seats and a chess
 * clock starts (tournament-room: the final-table formation). No columns when `featured_final_table` is off.
 */
function featuredFinalTableColumns(input, type, economy) {
  if (!input.featured_final_table) return {};
  if (economy !== 'play_money') throw bad('Cash Chip Featured Final Tables are not available yet.');
  if (!FFT_TYPES.has(type)) throw bad('A Featured Final Table is not available for Satellite, Shootout, All-in or Fold or Flipout events.');
  const hands = wholeNumber(input.fft_hands_per_level ?? DEFAULT_FFT_HANDS_PER_LEVEL, 'hands per final-table level', { min: MIN_FFT_HANDS_PER_LEVEL, max: MAX_FFT_HANDS_PER_LEVEL });
  return { featured_final_table: 1, fft_hands_per_level: hands };
}

/** GG final stages and breaks every core type shares. */
function sharedColumns(input, type) {
  const speed = input.speed === undefined ? (type === 'satellite' ? 'turbo' : 'regular') : String(input.speed);
  if (!SPEEDS.has(speed)) throw bad('Choose a speed: regular, turbo, hyper or slow.');
  const seats = [6, 8, 9].includes(Number(input.table_size)) ? Number(input.table_size) : 9;
  return {
    payout_curve: 'gg',
    structure_type: speed,
    break_every_min: 60,
    break_len_min: 5,
    break_sync_min: 55,
    hand_for_hand: 1,
    late_reg_itm_close: 1,
    unreg_cutoff_min: 2,
    seats_per_table: seats,
    final_table_seats: seats,
    n_stacks: 1,
    reentry_max: 0,
    rebuy_max: 0,
    rebuy_until_level: 0,
    rebuy_cost: 0,
    rebuy_chips: 0,
    addon_cost: 0,
    addon_fee: 0,
    addon_chips: 0,
    bounty_variant: '',
    bounty: 0,
    time_limit_min: 0,
    survival_top_n: 0,
    early_bird_pct: 0,
    featured_final_table: 0,
    fft_hands_per_level: DEFAULT_FFT_HANDS_PER_LEVEL,
  };
}

/**
 * The tournament columns for one organizer event of `type`. Throws a 400 error with a message
 * for the organizer when the input or the economy/type combination is not supported.
 * `target` is the satellite's validated target event (see satelliteTargetProblem).
 */
export function organizerTournamentColumns(input = {}, { economy = 'play_money', target = null } = {}) {
  const type = String(input.type || '');
  const spec = ORGANIZER_TOURNAMENT_TYPES[type];
  if (!spec) throw bad('Choose a tournament type.');
  const support = organizerTypeSupport(economy)[type];
  if (!support.supported) throw bad(support.reason);
  const buyin = Math.max(0, Math.round(Number(input.buyin) || 0));
  const startingStack = Math.max(100, Math.round(Number(input.starting_stack) || 10_000));
  const columns = { ...sharedColumns(input, type), ...gameColumns(input, type), mode: spec.mode, ...timeLimitColumns(input, type, economy), ...earlyBirdColumns(input, type, economy), ...featuredFinalTableColumns(input, type, economy) };

  if (type === 'reentry') {
    const max = wholeNumber(input.reentry_max ?? 0, 're-entries', { min: 1, unlimited: true });
    return { ...columns, reentry_max: withReentries(max, input) };
  }
  if (type === 'rebuy_addon') {
    const rebuys = wholeNumber(input.rebuy_max ?? 0, 'rebuys', { min: 1, unlimited: true });
    const until = Number(input.rebuy_until_level);
    if (!Number.isSafeInteger(until) || until < 1 || until >= MAX_TOURNAMENT_LEVEL) throw bad('Choose the last blind level for rebuys.');
    const addonChips = reloadAmount(input.addon_chips, 'Add-on chips');
    const rebuyCost = reloadAmount(input.rebuy_cost ?? buyin, 'Rebuy price');
    // A stored rebuy price of 0 means "charge the buy-in", so a free rebuy cannot be stored.
    if (buyin > 0 && rebuyCost === 0) throw bad('Rebuy price must be more than 0 for a paid tournament.');
    return {
      ...columns,
      rebuy_max: rebuys,
      rebuy_until_level: until,
      rebuy_cost: rebuyCost,
      rebuy_chips: Math.max(100, reloadAmount(input.rebuy_chips ?? startingStack, 'Rebuy chips') || startingStack),
      addon_chips: addonChips,
      addon_cost: addonChips ? reloadAmount(input.addon_cost ?? buyin, 'Add-on price') : 0,
      addon_fee: addonChips ? reloadAmount(input.addon_fee, 'Add-on fee') : 0,
    };
  }
  if (type === 'pko') {
    return { ...columns, bounty_variant: 'pko', bounty: bountyWithinBuyin(input, buyin), reentry_max: withReentries(optionalReentries(input, economy), input) };
  }
  if (type === 'knockout') {
    // A fixed bounty: paid whole to whoever knocks the player out, and never added to anyone's head.
    return { ...columns, bounty_variant: '', bounty: bountyWithinBuyin(input, buyin), reentry_max: withReentries(optionalReentries(input, economy), input) };
  }
  if (type === 'mystery') {
    return { ...columns, bounty: bountyWithinBuyin(input, buyin), reentry_max: withReentries(optionalReentries(input, economy), input) };
  }
  if (type === 'nstack') {
    // A freezeout: each player picks 1 to N stacks at registration; reserves join when late registration closes.
    return { ...columns, n_stacks: wholeNumber(input.n_stacks ?? DEFAULT_N_STACKS, 'stacks', { min: 2, max: MAX_N_STACKS }) };
  }
  if (type === 'shootout') {
    // GG shootout: each table plays down to one winner, who moves on with a fresh stack; the
    // field is fixed at the start, so there is no late registration or re-entry.
    return { ...columns, late_reg: 0 };
  }
  if (type === 'aof') {
    // GG All-in or Fold: Hold'em where every action is all-in or fold, starting at 8 big blinds,
    // with blinds up every hand (the aof_step ladder) and no ante, breaks or late registration.
    return {
      ...columns, game: 'aof', format: 'NLH', structure_type: 'aof_step', starting_stack: AOF_STARTING_STACK,
      late_reg: 0, break_every_min: 0, break_len_min: 0, break_sync_min: null,
    };
  }
  if (type === 'flipout') {
    // GG Flipout: every player is all-in every hand, so blinds never decide anything and the
    // event runs in minutes. The field is set at the start: no late registration, re-entry or breaks.
    return { ...columns, structure_type: 'hyper', late_reg: 0, break_every_min: 0, break_len_min: 0, break_sync_min: null };
  }
  if (type === 'satellite') {
    if (!target) throw bad('Choose the target tournament this satellite awards seats to.');
    const seat = Math.max(0, Number(target.buyin) || 0) + Math.max(0, Number(target.fee) || 0);
    const reentries = withReentries(optionalReentries(input, economy), input);
    satelliteFunding(input, buyin, seat, reentries);
    return {
      ...columns,
      target_tournament_id: target.id,
      target_buyin: seat,
      satellite_auto_end: 1,
      ticket: String(target.name || 'Tournament seat').slice(0, 80),
      reentry_max: reentries,
    };
  }
  return columns;
}

/**
 * Why `target` cannot be this organizer's satellite target, or null when it can: it must be the
 * same organizer's private event, in the same economy, still registering, not a satellite, a
 * regular Hold'em event (seat redemption admits no other ruleset), and start after the satellite does.
 */
export function satelliteTargetProblem(target, { organizerId, economy, satelliteStart, now = Date.now() }) {
  if (!target) return 'Target tournament not found.';
  if (Number(target.owner_id) !== Number(organizerId) || !Number(target.private)) return 'Choose one of your own tournaments as the target.';
  const targetPlayMoney = !!Number(target.play_money);
  if (targetPlayMoney !== (economy === 'play_money') || (!targetPlayMoney && !Number(target.chip_economy) !== (economy === 'play_money'))) {
    return 'The target must use the same economy as the satellite.';
  }
  if (target.status !== 'registering') return 'The target must still be registering.';
  if (target.mode === 'SATELLITE') return 'A satellite cannot award seats to another satellite.';
  if (target.phase_type === 'final') return 'A satellite cannot target a Final Day directly; target a Day 1 flight instead.';
  if (String(target.ruleset || '')) return 'The target must be a regular Hold\'em tournament.';
  if (!(Number(target.buyin || 0) + Number(target.fee || 0) > 0)) return 'Choose a target with a positive entry cost (buy-in plus fee).';
  const targetStart = Date.parse(target.start_at || '');
  const ownStart = Date.parse(satelliteStart || '') || now;
  if (!Number.isFinite(targetStart) || targetStart <= ownStart || targetStart <= now) return 'The target must start after the satellite.';
  return null;
}

/**
 * Validate GG phased multi-day settings for an organizer core tournament.
 * Returns null for a single-day event, `{ kind: 'pair', ... }` when creating a Day 1 + Final Day
 * pair together (`multi_day: true`), or `{ kind: 'flight', ... }` when attaching an additional
 * Day 1 flight to an existing Final Day (`phase_target_id`).
 */
export function organizerPhaseSettings(input = {}, { organizerId, startMs, now = Date.now(), finalTarget = null } = {}) {
  const wantsPair = input.multi_day === true;
  const targetId = String(input.phase_target_id || '').trim();
  if (!wantsPair && !targetId) return null;
  if (wantsPair && targetId) throw bad('Choose either a new Multi-Day pair or an existing Final Day, not both.');
  const type = String(input.type || '');
  if (type === 'satellite') throw bad('Satellites cannot be configured as multi-day phased events.');
  if (Number(input.time_limit_min) > 0) throw bad('Multi-day phased events do not support a time limit yet.');
  if (Number(input.early_bird_pct) > 0) throw bad('Multi-day phased events do not support an Early Bird bonus yet.');
  if (input.featured_final_table) throw bad('Multi-day phased events do not support a Featured Final Table yet.');
  if (type === 'pko' || type === 'mystery') throw bad('Multi-day phased events do not support PKO or Mystery Bounty yet.');
  if (type === 'knockout') throw bad('Multi-day phased events do not support Knockout yet.');
  if (type === 'nstack' || type === 'shootout' || type === 'aof' || type === 'flipout') throw bad('Multi-day phased events do not support N-Stack, Shootout, All-in or Fold or Flipout yet.');

  const advancePct = input.day1_advance_pct === undefined ? 15 : Number(input.day1_advance_pct);
  if (!Number.isSafeInteger(advancePct) || advancePct < MIN_ADVANCE_PCT || advancePct > MAX_ADVANCE_PCT) {
    throw bad(`Advance percentage must be a whole number from ${MIN_ADVANCE_PCT}% to ${MAX_ADVANCE_PCT}%.`);
  }
  const carryMode = input.day1_carry_mode === undefined ? 'best' : String(input.day1_carry_mode);
  if (!CARRY_MODES.has(carryMode)) throw bad('Choose a multi-flight stack rule: best or combine.');

  if (wantsPair) {
    const finalMs = Date.parse(String(input.final_start_at || ''));
    if (!Number.isFinite(finalMs) || finalMs <= now) throw bad('Choose a future start time for the Final Day.');
    if (!Number.isFinite(startMs) || finalMs <= startMs) throw bad('The Final Day must start after Day 1.');
    return { kind: 'pair', day1_advance_pct: advancePct, day1_carry_mode: carryMode, final_start_at: new Date(finalMs).toISOString() };
  }

  if (!finalTarget || Number(finalTarget.owner_id) !== Number(organizerId) || !Number(finalTarget.private)) {
    throw bad('Choose one of your own Final Day tournaments.');
  }
  if (!Number(finalTarget.play_money) || finalTarget.phase_type !== 'final' || !String(finalTarget.phase_group || '').trim() || finalTarget.mode !== 'STANDARD') {
    throw bad('Day 1 flights can only feed a standard Play Money Final Day tournament.');
  }
  if (finalTarget.status !== 'registering') throw bad('That Final Day is no longer accepting Day 1 flights.');
  const finalMs = Date.parse(finalTarget.start_at || '');
  if (!Number.isFinite(finalMs) || finalMs <= startMs || finalMs <= now) {
    throw bad('The Final Day must start after this Day 1 flight.');
  }
  return {
    kind: 'flight',
    phase_group: String(finalTarget.phase_group),
    day1_advance_pct: input.day1_advance_pct === undefined ? (Number(finalTarget.day1_advance_pct) || 15) : advancePct,
    day1_carry_mode: String(finalTarget.day1_carry_mode || 'best'),
  };
}
