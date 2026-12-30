export type BetValue = number | 'pot' | 'max';
export type BetPrefs = { opening: BetValue[]; normal: BetValue[] };
export const OPENING_CHOICES: BetValue[] = [2, 2.5, 3, 3.5, 4, 4.5, 5, 'pot'];
export const NORMAL_CHOICES: BetValue[] = [33, 50, 66, 75, 80, 90, 100, 'max'];
/** The table shows three bet presets per row. */
export const PRESET_COUNT = 3;
export const DEFAULT_BETS: BetPrefs = { opening: [2, 3, 'pot'], normal: [50, 75, 100] };
export const CARD_BACKS = [
  { id: 'red-pattern', label: 'Red pattern' },
  { id: 'blue-pattern', label: 'Blue pattern' },
  { id: 'green-pattern', label: 'Green pattern' },
  { id: 'black-pattern', label: 'Black pattern' },
  { id: 'orange-pattern', label: 'Orange pattern' },
  { id: 'pink-pattern', label: 'Pink pattern' },
  { id: 'gray-pattern', label: 'Gray pattern' },
  { id: 'gg-gray', label: 'OP gray' },
  { id: 'red-plain', label: 'Red plain' },
] as const;
export type CardBack = (typeof CARD_BACKS)[number]['id'];

export function readBetPrefs(): BetPrefs {
  try {
    const p = JSON.parse(localStorage.getItem('ggpoker.betPrefs') || '');
    if (Array.isArray(p?.opening) && p.opening.length === PRESET_COUNT && Array.isArray(p?.normal) && p.normal.length === PRESET_COUNT) {
      if (p.opening.every((v: any) => OPENING_CHOICES.includes(v)) && p.normal.every((v: any) => NORMAL_CHOICES.includes(v))) return p;
    }
  } catch { /* use defaults */ }
  return { opening: [...DEFAULT_BETS.opening], normal: [...DEFAULT_BETS.normal] };
}

export type PresetRow = keyof BetPrefs;
export const PRESET_CHOICES: Record<PresetRow, readonly BetValue[]> = { opening: OPENING_CHOICES, normal: NORMAL_CHOICES };

/** A copy of the presets with one chip changed; the same object back when the change is not allowed. */
export function withPreset(prefs: BetPrefs, row: PresetRow, index: number, value: BetValue): BetPrefs {
  if (!Number.isInteger(index) || index < 0 || index >= prefs[row].length) return prefs;
  if (!PRESET_CHOICES[row].includes(value)) return prefs;
  return { ...prefs, [row]: prefs[row].map((v, i) => (i === index ? value : v)) };
}

export function readCardBack(): CardBack {
  const v = localStorage.getItem('ggpoker.cardBack');
  return (CARD_BACKS.some((b) => b.id === v) ? v : 'red-pattern') as CardBack;
}

export function readDealSpeed(): number {
  const n = Number(localStorage.getItem('ggpoker.dealSpeed') || 3);
  return Math.max(1, Math.min(5, Number.isFinite(n) ? n : 3));
}

export function dealDuration(speed: number): number {
  return [0, .7, .58, .42, .32, .25][Math.max(1, Math.min(5, speed))];
}

export function betLabel(v: BetValue, opening: boolean): string {
  if (v === 'pot') return 'Pot';
  if (v === 'max') return 'Max';
  return opening ? `${v}BB` : `${v}%`;
}

// Same rule as ceilToUnit in game/betting.ts; kept local because these modules are
// also loaded directly by Node's test runner, which cannot resolve extension-less imports.
function ceilToUnit(target: number, unit: number): number {
  const step = unit >= 1 ? unit : 1;
  return Math.ceil(target / step - 1e-9) * step;
}

export function betTarget(v: BetValue, opening: boolean, state: { pot: number; currentBet: number; bb: number }, toCall: number, minTo: number, maxTo: number, roundUnit = 1): number {
  let target: number;
  if (v === 'max') target = maxTo;
  else if (opening) {
    target = v === 'pot' ? state.currentBet + state.pot + toCall : Math.round(Number(v) * state.bb);
  } else if (v === 'pot') {
    target = state.currentBet + state.pot + toCall;
  } else {
    // Native normal shortcuts ceil to the rounding unit before the legal clamp.
    target = ceilToUnit(state.currentBet + (state.pot + toCall) * (Number(v) / 100), roundUnit);
  }
  return Math.max(minTo, Math.min(maxTo, target));
}

/**
 * The shortcuts as shown. When a stack is too short for a shortcut, it used to repeat all-in under its own label;
 * now the first one that is too big reads Max and the rest of them step back (null).
 */
export function shownBets(values: readonly BetValue[], opening: boolean, state: { pot: number; currentBet: number; bb: number }, toCall: number, maxTo: number): (BetValue | null)[] {
  let hasMax = values.includes('max');
  return values.map((v) => {
    if (v === 'max' || betTarget(v, opening, state, toCall, 0, Infinity) <= maxTo) return v;
    if (hasMax) return null;
    hasMax = true;
    return 'max';
  });
}

/** Small blind, or one chip when "Don't round to nearest blind" is on. */
export function shortcutRoundUnit(options: Pick<BettingOptions, 'dontRound'>, sb: number): number {
  return options.dontRound ? 1 : Math.max(1, Number(sb) || 1);
}


export type StackMode = 'chips' | 'bb';
export function readStackMode(): StackMode {
  const v = localStorage.getItem('ggpoker.stackMode');
  return v === 'bb' ? v : 'chips';
}


/**
 * Betting behaviour, ported from the reference clone's Betting options:
 * wheel direction, the unit a wheel/step changes, and whether Enter asks
 * first. Native defaults are wheel-up increases, big blinds and Always
 * confirm.
 */
export type BettingOptions = {
  wheelUp: 'increase' | 'decrease';
  unit: 'bb' | 'sb';
  confirm: 'always' | 'never';
  /** "Don't round to nearest blind": shortcuts ceil to one chip instead of the small blind. */
  dontRound: boolean;
};

export const DEFAULT_BETTING_OPTIONS: BettingOptions = {
  wheelUp: 'increase',
  unit: 'bb',
  confirm: 'always',
  dontRound: false,
};

export function normalizeBettingOptions(raw: unknown): BettingOptions {
  const p = (raw || {}) as Partial<BettingOptions>;
  return {
    wheelUp: p.wheelUp === 'decrease' ? 'decrease' : 'increase',
    unit: p.unit === 'sb' ? 'sb' : 'bb',
    confirm: p.confirm === 'never' ? 'never' : 'always',
    dontRound: p.dontRound === true,
  };
}

export const BETTING_OPTIONS_KEY = 'ggpoker.bettingOptions';

/** A copy of the betting options with bet confirmation switched on or off. */
export function withConfirmBets(opts: BettingOptions, on: boolean): BettingOptions {
  return { ...opts, confirm: on ? 'always' : 'never' };
}

export function readBettingOptions(): BettingOptions {
  try {
    const raw = localStorage.getItem(BETTING_OPTIONS_KEY);
    if (raw != null) return normalizeBettingOptions(JSON.parse(raw));
    // Migration from the earlier single switch; only an explicit '0' turns
    // confirmation off, otherwise follow the native Always-confirm default.
    if (localStorage.getItem('ggpoker.confirmBet') === '0') {
      return { ...DEFAULT_BETTING_OPTIONS, confirm: 'never' };
    }
  } catch { /* fall through to defaults */ }
  return { ...DEFAULT_BETTING_OPTIONS };
}

/** The chip amount one wheel notch or +/- press moves. */
export function betUnitOf(options: Pick<BettingOptions, 'unit'>, sb: number, bb: number): number {
  const value = options.unit === 'sb' ? sb : bb;
  return Math.max(1, Number(value) || 1);
}

/** Card inspection on fresh deals; an explicit saved opt-out is respected. */
export function readSqueeze(): boolean {
  return localStorage.getItem('ggpoker.squeeze') !== '0';
}

/** The native "Always confirm" option: ask before chips leave the stack. */
export function readConfirmBet(): boolean {
  return readBettingOptions().confirm === 'always';
}

export type BetRequest = { action: 'raise' | 'allin'; amount: number; confirm: boolean };

/**
 * What one Enter press should do on my turn. The native client documents
 * Enter-to-bet plus an "Always confirm" option, so this returns the action and
 * whether the caller must ask first. Null when there is nothing to bet.
 */
export function enterBetRequest({ myTurn, canRaise, raiseTo, allInTo, confirm = false, allInOrFold = false }: {
  myTurn: boolean;
  canRaise: boolean;
  raiseTo: number;
  allInTo: number;
  confirm?: boolean;
  /** All-in or Fold tables: the only bet is the shove. */
  allInOrFold?: boolean;
}): BetRequest | null {
  if (!myTurn) return null;
  if (allInOrFold) return allInTo > 0 ? { action: 'allin', amount: allInTo, confirm: !!confirm } : null;
  if (!canRaise) return null;
  if (!Number.isFinite(raiseTo) || raiseTo <= 0) return null;
  const amount = Math.round(raiseTo);
  return { action: amount >= allInTo ? 'allin' : 'raise', amount, confirm: !!confirm };
}

/** Settings → Table: chat bubbles over seats and seat reactions (both on by default). */
export const CHAT_BUBBLES_KEY = 'ggpoker.chatBubbles';
export const REACTIONS_KEY = 'ggpoker.reactions';
export function readShowChatBubbles(): boolean {
  return localStorage.getItem(CHAT_BUBBLES_KEY) !== '0';
}
export function readShowReactions(): boolean {
  return localStorage.getItem(REACTIONS_KEY) !== '0';
}
