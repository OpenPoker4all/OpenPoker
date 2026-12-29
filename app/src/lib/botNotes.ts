// The bots' own reasons for their moves, sent by the server after the hand (server/bot-brain.js).
export type BotNote = {
  readonly seat: number; readonly nick: string; readonly street: string; readonly action: string; readonly reason: string;
  /** Estimated win chance in percent, after the learned correction. */
  readonly win: number;
  /** Win chance at which a call breaks even, in percent; null when there was nothing to call. */
  readonly price: number | null;
  /** Points the bots' past results added to (or took off) this estimate. */
  readonly learned: number;
};
export type BotHand = { readonly handNo: number; readonly notes: readonly BotNote[] };

const STREETS: Readonly<Record<string, string>> = { preflop: 'Before the flop', flop: 'Flop', turn: 'Turn', river: 'River' };
const ACTIONS: Readonly<Record<string, string>> = { fold: 'folded', check: 'checked', call: 'called', raise: 'raised', allin: 'went all-in' };

/** "Flop: called" */
export function moveTitle(note: BotNote): string {
  const action = note.action === 'raise' && note.price === null ? 'bet' : ACTIONS[note.action] || note.action;
  return `${STREETS[note.street] || note.street}: ${action}`;
}

/** Bots call only with a margin over the price (CALL_MARGIN in server/bot-brain.js), so they can pass up a fair price. */
const MARGIN = 'bots want about 5 points to spare';

/** The numbers and the rule behind one move, in two or three short sentences. */
export function moveReason({ reason, win, price }: BotNote): string {
  const chance = `Estimated win chance ${win}%.`;
  const cost = `Estimated win chance ${win}%, and a call needed ${price ?? 0}%.`;
  const close = price !== null && win >= price;
  switch (reason) {
    case 'value': return `${price === null ? chance : cost} Strong enough to put more chips in.`;
    case 'price_good': return `${cost} The price was good.`;
    case 'price_bad': return `${cost} ${close ? `Too close: ${MARGIN}.` : 'Too expensive to continue.'}`;
    case 'gamble': return `${cost} ${close ? `A close call: ${MARGIN}, but they sometimes` : 'Not a good price: bots sometimes'} call anyway, so they are harder to read.`;
    case 'bluff': return `${chance} A bluff: betting can win when everyone folds.`;
    case 'shove': return `${chance} Good enough to go all-in.`;
    case 'no_shove': return `${chance} Not enough to go all-in.`;
    default: return `${chance} Checking was free.`;
  }
}

/** What past hands changed in this estimate, or null when they changed nothing. */
export function learnedLine({ learned }: BotNote): string | null {
  if (!learned) return null;
  const points = Math.abs(learned);
  return learned < 0
    ? `Learned: bots won less often than they expected in spots like this, so this estimate is ${points} points lower.`
    : `Learned: bots won more often than they expected in spots like this, so this estimate is ${points} points higher.`;
}

/** The newest finished hand's notes: a new hand keeps showing the previous one until it ends too. */
export function latestBotHand(previous: BotHand | null, state: { handNo: number; botNotes?: readonly BotNote[] } | null): BotHand | null {
  if (!state?.botNotes?.length || previous?.handNo === state.handNo) return previous;
  return { handNo: state.handNo, notes: state.botNotes };
}

/** Notes grouped by bot, in the order the bots first acted. */
export function notesByBot(notes: readonly BotNote[]): readonly { readonly seat: number; readonly nick: string; readonly notes: readonly BotNote[] }[] {
  const seats = [...new Set(notes.map((n) => n.seat))];
  return seats.map((seat) => {
    const own = notes.filter((n) => n.seat === seat);
    return { seat, nick: own[0].nick, notes: own };
  });
}
