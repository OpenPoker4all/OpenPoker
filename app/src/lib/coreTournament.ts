// The organizer builder's core tournament types (server mapping: server/organizer-tournament-types.js).

export type CoreType = 'freezeout' | 'reentry' | 'rebuy_addon' | 'pko' | 'knockout' | 'mystery' | 'satellite' | 'nstack' | 'shootout' | 'aof' | 'flipout';
export type CoreSpeed = 'regular' | 'turbo' | 'hyper' | 'slow';
export type Reloads = number | 'unlimited';
export type Day1CarryMode = 'best' | 'combine';
export type CoreGame = 'NLH' | 'PLO' | 'PLO-5' | 'PLO-6' | 'Short Deck';

/** The games an organizer event can deal (server: gameColumns). All-in or Fold and Flipout are Hold'em only. */
export const CORE_GAMES: ReadonlyArray<{ key: CoreGame; label: string; blurb: string }> = [
  { key: 'NLH', label: "Hold'em", blurb: "No-Limit Hold'em: two hole cards." },
  { key: 'PLO', label: 'PLO', blurb: 'Pot-Limit Omaha: four hole cards, use exactly two. Bets are capped at the pot.' },
  { key: 'PLO-5', label: 'PLO-5', blurb: 'Pot-Limit Omaha with five hole cards: still use exactly two. Bets are capped at the pot.' },
  { key: 'PLO-6', label: 'PLO-6', blurb: 'Pot-Limit Omaha with six hole cards: still use exactly two. Tables are 6-max.' },
  { key: 'Short Deck', label: 'Short Deck', blurb: 'A 36-card deck with no 2s to 5s. A flush beats a full house.' },
];

export type TableSize = 6 | 8 | 9;
export const TABLE_SIZES: ReadonlyArray<TableSize> = [6, 8, 9];
// Six hole cards each leave one deck enough for 7 players at most (server: gameColumns).
const PLO6_TABLE_SIZES: ReadonlyArray<TableSize> = [6];

/** The table sizes the chosen game allows. */
export const tableSizesFor = (form: Pick<CoreForm, 'game'>): ReadonlyArray<TableSize> => form.game === 'PLO-6' ? PLO6_TABLE_SIZES : TABLE_SIZES;

/** Choose the game, moving the table to a size that game allows. */
export function withGame(form: CoreForm, game: CoreGame): CoreForm {
  const next = { ...form, game };
  const sizes = tableSizesFor(next);
  return sizes.includes(next.table_size) ? next : { ...next, table_size: sizes[0] };
}

export const CORE_TYPES: ReadonlyArray<{ key: CoreType; label: string; blurb: string }> = [
  { key: 'freezeout', label: 'Freezeout', blurb: 'One entry per player. Bust and you are out.' },
  { key: 'reentry', label: 'Re-entry', blurb: 'Busted players can buy a fresh stack during late registration.' },
  { key: 'rebuy_addon', label: 'Rebuy + Add-on', blurb: 'Rebuy when short in the early levels, then one add-on at the break.' },
  { key: 'pko', label: 'Bounty (PKO)', blurb: 'Part of the buy-in is a bounty. Half of each bounty won is paid, half grows your own.' },
  { key: 'knockout', label: 'Knockout', blurb: 'Part of the buy-in is a fixed bounty, paid whole to whoever knocks you out.' },
  { key: 'mystery', label: 'Mystery Bounty', blurb: 'Bounty share funds hidden prizes, drawn when you knock someone out in the money.' },
  { key: 'satellite', label: 'Satellite', blurb: 'Winners get a seat in one of your later events. Ends when the seats are won.' },
  { key: 'nstack', label: 'N-Stack', blurb: 'One buy-in, several stacks: start with some and the rest join when late registration ends.' },
  { key: 'shootout', label: 'Shootout', blurb: 'Win your table to move on. Winners meet with fresh stacks until one table is left.' },
  { key: 'aof', label: 'All-in or Fold', blurb: 'Every decision is shove or fold. Eight big blinds, blinds up every hand.' },
  { key: 'flipout', label: 'Flipout', blurb: 'Everyone is all-in every hand, with no decisions. Last player standing wins.' },
];

/** Stack counts an organizer may offer in an N-Stack event (server: MAX_N_STACKS). */
export const N_STACK_CHOICES = [2, 3, 4, 5] as const;

export const CORE_SPEEDS: ReadonlyArray<{ key: CoreSpeed; label: string; levelMinutes: number }> = [
  { key: 'slow', label: 'Deep', levelMinutes: 12 }, { key: 'regular', label: 'Regular', levelMinutes: 10 },
  { key: 'turbo', label: 'Turbo', levelMinutes: 5 }, { key: 'hyper', label: 'Hyper', levelMinutes: 3 },
];

/** Change the blind structure and reset the level length to that structure's usual minutes. */
export const withSpeed = (form: CoreForm, speed: CoreSpeed): CoreForm =>
  ({ ...form, speed, blind_speed: CORE_SPEEDS.find((s) => s.key === speed)?.levelMinutes ?? form.blind_speed });

/** The most players one event can seat (server/tournament-capacity.js). */
export const MAX_TOURNAMENT_PLAYERS = 144;

export type CoreForm = {
  type: CoreType; game: CoreGame; name: string; speed: CoreSpeed; blind_speed: number; start_at: string;
  buyin: number; fee: number; starting_stack: number; table_size: TableSize; max_players: number; late_reg: number;
  reentry_max: Reloads; rebuy_max: Reloads; rebuy_until_level: number; rebuy_cost: number; rebuy_chips: number;
  addon_chips: number; addon_cost: number; addon_fee: number; bounty: number; target_tournament_id: string; n_stacks: number;
  multi_day: boolean; final_start_at: string; day1_advance_pct: number; day1_carry_mode: Day1CarryMode;
  /** Minutes until the survival cutoff; 0 = no time limit. */
  time_limit_min: number; survival_top_n: number;
  /** Bonus starting chips (percent) for registering before the start; 0 = no Early Bird. */
  early_bird_pct: number;
  /** GG Featured Final Table, with its levels counted in hands. */
  featured_final_table: boolean; fft_hands_per_level: number;
};

function addHoursLocal(localDateTime: string, hours: number): string {
  const ms = Date.parse(localDateTime);
  if (!Number.isFinite(ms)) return localDateTime;
  const d = new Date(ms + hours * 3_600_000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const defaultCoreForm = (startLocal: string): CoreForm => ({
  type: 'freezeout', game: 'NLH', name: '', speed: 'regular', blind_speed: 10, start_at: startLocal,
  buyin: 1000, fee: 100, starting_stack: 10000, table_size: 8, max_players: MAX_TOURNAMENT_PLAYERS, late_reg: 90,
  reentry_max: 2, rebuy_max: 'unlimited', rebuy_until_level: 6, rebuy_cost: 1000, rebuy_chips: 10000,
  addon_chips: 15000, addon_cost: 1000, addon_fee: 0, bounty: 500, target_tournament_id: '', n_stacks: 3,
  multi_day: false, final_start_at: addHoursLocal(startLocal, 24), day1_advance_pct: 15, day1_carry_mode: 'best',
  time_limit_min: 0, survival_top_n: DEFAULT_SURVIVORS, early_bird_pct: 0,
  featured_final_table: false, fft_hands_per_level: DEFAULT_FFT_HANDS_PER_LEVEL,
});

/** GG Featured Final Table (server: featuredFinalTableColumns): types that play down to an ordinary final table. */
const FFT_TYPES: ReadonlySet<CoreType> = new Set(['freezeout', 'reentry', 'rebuy_addon', 'pko', 'knockout', 'mystery', 'nstack']);
export const FFT_HANDS_RANGE = { min: 5, max: 30 } as const;

/** Whether this form's type can have a Featured Final Table (single-day events with an ordinary final table). */
export const fftAllowed = (form: CoreForm): boolean => FFT_TYPES.has(form.type) && !form.multi_day;
export const fftOn = (form: CoreForm): boolean => fftAllowed(form) && form.featured_final_table;

/** Turn the Featured Final Table on (ending multi-day) or off. */
export const withFeaturedFinalTable = (form: CoreForm, on: boolean): CoreForm =>
  (on ? { ...form, featured_final_table: true, multi_day: false } : { ...form, featured_final_table: false });

/** GG Early Bird (server: earlyBirdColumns): the types with a normal starting stack, and the bonus bounds. */
const EARLY_BIRD_TYPES: ReadonlySet<CoreType> = new Set(['freezeout', 'reentry', 'rebuy_addon', 'pko', 'knockout', 'mystery', 'satellite']);
export const DEFAULT_EARLY_BIRD_PCT = 10;
export const EARLY_BIRD_RANGE = { min: 5, max: 50 } as const;

/** Whether this form's type can take an Early Bird bonus (single-day events with a normal stack). */
export const earlyBirdAllowed = (form: CoreForm): boolean => EARLY_BIRD_TYPES.has(form.type) && !form.multi_day;
export const earlyBirdOn = (form: CoreForm): boolean => earlyBirdAllowed(form) && form.early_bird_pct > 0;

/** Turn the Early Bird bonus on (at GG's usual 10%, ending multi-day) or off. */
export const withEarlyBird = (form: CoreForm, on: boolean): CoreForm =>
  (on ? { ...form, early_bird_pct: form.early_bird_pct || DEFAULT_EARLY_BIRD_PCT, multi_day: false } : { ...form, early_bird_pct: 0 });

/** The chips an early registrant starts with. */
export const earlyBirdStack = (form: CoreForm): number => form.starting_stack + Math.floor((form.starting_stack * form.early_bird_pct) / 100);

/** GG time-limited events (server: timeLimitColumns): the types that take a cutoff, and its bounds. */
const TIME_LIMIT_TYPES: ReadonlySet<CoreType> = new Set(['freezeout', 'reentry', 'pko']);
export const DEFAULT_TIME_LIMIT_MIN = 60;
export const TIME_LIMIT_RANGE = { min: 10, max: 240 } as const;
export const SURVIVOR_RANGE = { min: 2, max: 100 } as const;

/** Whether this form's type can take a time limit (single-day Freezeout, Re-entry or PKO). */
export const timeLimitAllowed = (form: CoreForm): boolean => TIME_LIMIT_TYPES.has(form.type) && !form.multi_day;
const timeLimitOn = (form: CoreForm): boolean => timeLimitAllowed(form) && form.time_limit_min > 0;

/** Turn the time limit on (at the default minutes, ending multi-day) or off. */
export const withTimeLimit = (form: CoreForm, on: boolean): CoreForm =>
  (on ? { ...form, time_limit_min: form.time_limit_min || DEFAULT_TIME_LIMIT_MIN, multi_day: false } : { ...form, time_limit_min: 0 });

/** Validation message for the time limit, or undefined when valid (server: timeLimitColumns). */
export function timeLimitProblem(form: CoreForm): string | undefined {
  if (!timeLimitOn(form)) return undefined;
  if (form.late_reg >= form.time_limit_min) return `Late registration must close before the time limit: make it shorter than ${form.time_limit_min} minutes.`;
  if (form.survival_top_n >= form.max_players) return `Survivors must be fewer than the ${form.max_players}-player limit.`;
  return undefined;
}

/** Types that deal Hold'em whatever game the form holds (server: gameColumns). */
const holdemOnly = (type: CoreType) => type === 'aof' || type === 'flipout';

/** Types the GG phased Day 1 -> Final engine does not run yet. */
const DEFAULT_SURVIVORS = 9;
const DEFAULT_FFT_HANDS_PER_LEVEL = 10;
const SINGLE_DAY_TYPES: ReadonlySet<CoreType> = new Set(['satellite', 'nstack', 'shootout', 'aof', 'flipout']);

/** The request body for POST /api/tournaments/host: shared fields plus only the chosen type's own. */
export function corePayload(form: CoreForm, startIso: string): Record<string, unknown> {
  const canMultiDay = form.multi_day && !SINGLE_DAY_TYPES.has(form.type) && !isBounty(form.type);
  const finalMs = canMultiDay ? Date.parse(form.final_start_at) : NaN;
  const multiDay = canMultiDay
    ? {
      multi_day: true,
      final_start_at: Number.isFinite(finalMs) ? new Date(finalMs).toISOString() : form.final_start_at,
      day1_advance_pct: form.day1_advance_pct,
      day1_carry_mode: form.day1_carry_mode,
    }
    : {};
  const shared = {
    economy: 'play_money', type: form.type, format: holdemOnly(form.type) ? 'NLH' : form.game, name: form.name.trim(), speed: form.speed, blind_speed: form.blind_speed, start_at: startIso,
    buyin: form.buyin, fee: form.fee, starting_stack: form.starting_stack, table_size: form.table_size,
    max_players: form.max_players, late_reg: form.late_reg,
    ...multiDay,
    ...(timeLimitOn(form) ? { time_limit_min: form.time_limit_min, survival_top_n: form.survival_top_n } : {}),
    ...(earlyBirdOn(form) ? { early_bird_pct: form.early_bird_pct } : {}),
    ...(fftOn(form) ? { featured_final_table: true, fft_hands_per_level: form.fft_hands_per_level } : {}),
  };
  const reentry = form.reentry_max === 'unlimited' || form.reentry_max > 0 ? { reentry_max: form.reentry_max } : {};
  switch (form.type) {
    case 'reentry': return { ...shared, reentry_max: form.reentry_max };
    case 'rebuy_addon': return {
      ...shared, rebuy_max: form.rebuy_max, rebuy_until_level: form.rebuy_until_level, rebuy_cost: form.rebuy_cost, rebuy_chips: form.rebuy_chips,
      ...(form.addon_chips > 0 ? { addon_chips: form.addon_chips, addon_cost: form.addon_cost, addon_fee: form.addon_fee } : {}),
    };
    case 'pko':
    case 'knockout':
    case 'mystery': return { ...shared, bounty: form.bounty, ...reentry };
    case 'satellite': return { ...shared, target_tournament_id: form.target_tournament_id };
    case 'nstack': return { ...shared, n_stacks: form.n_stacks };
    case 'shootout':
    case 'aof':
    case 'flipout': return { ...shared, late_reg: 0 };
    default: return shared;
  }
}

type HostedEvent = { buyin?: number; fee?: number; id: string; name: string; mode: string; status: string; play_money?: number; start_at: string; ruleset?: string | null; phase_type?: string | null };

/** Events the server accepts as this organizer's satellite target, soonest first. */
export function satelliteTargets<T extends HostedEvent>(events: readonly T[], satelliteStartMs: number): T[] {
  return events
    .filter((e) => e.mode !== 'SATELLITE' && e.phase_type !== 'final' && !e.ruleset && Number(e.buyin || 0) + Number(e.fee || 0) > 0 && e.status === 'registering' && Number(e.play_money) === 1 && Date.parse(e.start_at) > satelliteStartMs)
    .sort((a, b) => Date.parse(a.start_at) - Date.parse(b.start_at));
}

/** The builder's switches. The types are combinations of them: rebuys and bounties don't mix, and N-Stack is a freezeout. */
type SpecialMode = 'satellite' | 'shootout' | 'aof' | 'flipout';
const SPECIAL_MODES: ReadonlySet<CoreType> = new Set<SpecialMode>(['satellite', 'shootout', 'aof', 'flipout']);
const isSpecialMode = (value: string): value is SpecialMode => SPECIAL_MODES.has(value as CoreType);

export type CoreOptions = { mode: 'regular' | SpecialMode; reentry: boolean; rebuy: boolean; bounty: boolean; bountyKind: 'pko' | 'knockout' | 'mystery'; nstack: boolean };

const DEFAULT_REENTRIES: Reloads = 2;
const isBounty = (type: CoreType) => type === 'pko' || type === 'knockout' || type === 'mystery';

export function optionsOf(form: CoreForm): CoreOptions {
  const bounty = isBounty(form.type);
  return {
    mode: isSpecialMode(form.type) ? form.type : 'regular',
    reentry: form.type === 'reentry' || (bounty && form.reentry_max !== 0),
    rebuy: form.type === 'rebuy_addon',
    bounty,
    bountyKind: form.type === 'mystery' || form.type === 'knockout' ? form.type : 'pko',
    nstack: form.type === 'nstack',
  };
}

const reentriesOn = (form: CoreForm): Reloads => (form.reentry_max === 0 ? DEFAULT_REENTRIES : form.reentry_max);

/** Flip one switch and return the form with the type that combination means. */
export function withOption<K extends keyof CoreOptions>(form: CoreForm, key: K, value: CoreOptions[K]): CoreForm {
  const now = optionsOf(form);
  switch (key) {
    case 'mode': return { ...form, type: isSpecialMode(String(value)) ? value as SpecialMode : 'freezeout', ...(value !== 'regular' ? { multi_day: false } : {}) };
    case 'nstack': return value ? { ...form, type: 'nstack', multi_day: false } : now.nstack ? { ...form, type: 'freezeout' } : form;
    case 'rebuy': return value ? { ...form, type: 'rebuy_addon' } : now.rebuy ? { ...form, type: 'freezeout' } : form;
    case 'bountyKind': return now.bounty ? { ...form, type: value as CoreType } : form;
    case 'bounty':
      if (value) return { ...form, type: now.bountyKind, bounty: form.bounty < form.buyin ? form.bounty : Math.max(1, Math.floor(form.buyin / 2)), reentry_max: now.reentry ? reentriesOn(form) : 0, multi_day: false };
      return { ...form, type: now.reentry ? 'reentry' : 'freezeout', reentry_max: reentriesOn(form) };
    case 'reentry':
      if (now.bounty) return { ...form, reentry_max: value ? reentriesOn(form) : 0 };
      return { ...form, type: value ? 'reentry' : 'freezeout', reentry_max: reentriesOn(form) };
    default: return form;
  }
}

/** A bounty event's buy-in as GG lists it: prize-pool part + bounty part + fee. Null for other types. */
export function bountySplit(form: CoreForm): { prize: number; bounty: number; fee: number; problem: string | undefined } | null {
  if (!isBounty(form.type)) return null;
  const problem = form.bounty >= form.buyin ? 'The bounty must be less than the prize.' : undefined;
  return { prize: form.buyin - form.bounty, bounty: form.bounty, fee: form.fee, problem };
}

const isHalfOf = (bounty: number, buyin: number) => bounty === Math.floor(buyin / 2) || bounty === Math.ceil(buyin / 2);

/**
 * A new buy-in. On a bounty event a half-and-half split (GG's usual PKO) stays half; any other
 * bounty is kept as typed, so editing the buy-in digit by digit never loses it.
 */
export function withBuyin(form: CoreForm, buyin: number): CoreForm {
  if (!isBounty(form.type) || !isHalfOf(form.bounty, form.buyin)) return { ...form, buyin };
  return { ...form, buyin, bounty: Math.max(1, Math.floor(buyin / 2)) };
}

/** Entries a satellite needs to start: enough buy-ins to fund one seat, and never fewer than two (server: minimumField). */
export function satelliteMinimumEntries(form: CoreForm, target: { buyin?: number; fee?: number } | undefined): number {
  const seat = Number(target?.buyin || 0) + Number(target?.fee || 0);
  return form.buyin > 0 && seat > 0 ? Math.max(2, Math.ceil(seat / form.buyin)) : 2;
}

/** Why this satellite's buy-ins cannot fund its seat, or undefined (server: satelliteFunding). */
export function satelliteFundingProblem(form: CoreForm, target: { buyin?: number; fee?: number } | undefined): string | undefined {
  if (!target) return undefined;
  if (form.buyin <= 0) return 'A satellite needs a buy-in above 0: the buy-ins pay for the seat.';
  const needed = satelliteMinimumEntries(form, target);
  // The builder hosts satellites as freezeouts (corePayload sends no re-entries), so players cap entries.
  if (needed > form.max_players) return `One seat needs ${needed} entries at this buy-in, more than the ${form.max_players}-player limit. Raise the buy-in or the limit.`;
  return undefined;
}

/** Re-entries close with late registration, so a limit with none is refused (server: withReentries). */
export function reentryProblem(form: CoreForm): string | undefined {
  return optionsOf(form).reentry && form.reentry_max !== 0 && form.late_reg <= 0
    ? 'Re-entries close with late registration: give it at least 1 minute, or turn re-entry off.'
    : undefined;
}

/** Validation message for GG multi-day phased settings, or undefined when valid (server: organizerPhaseSettings). */
export function multiDayProblem(form: CoreForm): string | undefined {
  if (!form.multi_day || SINGLE_DAY_TYPES.has(form.type)) return undefined;
  if (isBounty(form.type)) return 'Multi-day phased events do not support bounty events yet.';
  const startMs = Date.parse(form.start_at);
  const finalMs = Date.parse(form.final_start_at);
  if (!Number.isFinite(finalMs)) return 'Choose a valid start time for the Final Day.';
  if (Number.isFinite(startMs) && finalMs <= startMs) return 'The Final Day must start after Day 1.';
  return undefined;
}
