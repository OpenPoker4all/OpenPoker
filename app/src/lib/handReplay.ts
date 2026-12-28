// SPDX-License-Identifier: AGPL-3.0-only
// Rebuilds a stored hand one step at a time, and checks that its cards and chips add up.
// Kept free of React so it can be tested against hands the real table deals.

import { HAND_STREETS, STREET_BOARD_CARDS, type HandStreet } from './handDetail.ts';

type Seat = {
  id?: number | string; nick?: string; seat?: number; stack?: number; cards?: string[]; win?: number; totalBet?: number; returned?: number;
  folded?: boolean; inHand?: boolean; isBot?: boolean;
};
type Posted = { id?: number | string; amount?: number };
export type StoredHand = {
  players?: Seat[] | null; board?: string | string[] | null; pot?: number;
  actions?: { nick?: string; action?: string; amount?: number; street?: string }[] | null;
  result?: { rake?: number; reason?: string; boards?: string[][]; shared?: number; badBeat?: { shares?: { id?: number | string; amount?: number; departed?: boolean }[] }; winners?: { nick?: string; amount?: number }[] } | null;
  meta?: { button?: number; blinds?: { sb?: number; bb?: number; ante?: number } | null; anteMode?: string; bbAnte?: Posted; deadAnte?: Posted;
    /** What stood in front of everyone before the first action. Hands from before this was recorded lack it. */
    posts?: Posted[]; stage?: string; settledSeats?: { id?: number | string; kept?: string[] }[] } | null;
};

export type ReplaySeat = {
  key: string; id?: number | string; nick: string; seat: number; isBot: boolean; cards: string[]; stack: number; bet: number; folded: boolean; allIn: boolean;
  won: number; jackpot: number;
  /** Everything this player put in, once the hand is over. */
  paidIn: number | null;
};
export type ReplayStep = {
  kind: 'posts' | 'deal' | 'action' | 'returned' | 'result'; street: HandStreet; nick?: string; action?: string; amount?: number;
  /** Board cards on the table. */
  board: number; pot: number; seats: ReplaySeat[];
};
/** null: the record does not hold enough to tell. */
export type HandChecks = { cards: boolean | null; bets: boolean | null; payout: boolean | null; actions: boolean | null };
export type HandReplay = { steps: ReplayStep[]; board: string[]; boards: string[][]; checks: HandChecks; repeatedCards: string[];
  /** False when only the end is known: support staff's copy, and flip stages, which have no betting. */
  isReplayable: boolean };

const number = (value: unknown) => Number(value) || 0;
const list = <T,>(value: T[] | undefined | null): T[] => (Array.isArray(value) ? value : []);
const CARD = /^(?:[2-9TJQKA]|10)[cdhs]$/i;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

type Line = { key: string; id?: number | string; nick: string; cards: string[]; jackpot: number;
  /** Handed back when the pots were settled. */
  settled: number; seat: number; isBot: boolean; start: number; end: number; ante: number; posted: number; total: number; invested: number; win: number };

/** Who posts the blinds when nobody owes one from before, by the table's own rule. */
function blindSeats(seats: Seat[], button: number): [Seat?, Seat?] {
  const playing = seats.filter((seat) => seat.inHand !== false).sort((a, b) => number(a.seat) - number(b.seat));
  const after = [...playing.filter((seat) => number(seat.seat) > button), ...playing.filter((seat) => number(seat.seat) <= button)];
  if (after.length !== 2) return [after[0], after[1]];
  const small = after.find((seat) => seat.seat === button) ?? after[0];
  return [small, after.find((seat) => seat !== small)];
}

/**
 * What everyone put in before the first action. Blinds, straddles and antes are not in the action list,
 * so they are worked out from what the player had put in by the end of the hand.
 */
function openLines(hand: StoredHand): Line[] {
  const meta = hand.meta ?? {}, result = hand.result ?? {};
  const seats = list(hand.players), actions = list(hand.actions);
  const { sb = 0, bb = 0, ante = 0 } = meta.blinds ?? {};
  const [small, big] = blindSeats(seats, meta.button ?? -1);
  return seats.map((seat, index) => {
    const nick = String(seat.nick ?? ''), invested = number(seat.totalBet), settled = number(seat.returned), win = number(seat.win);
    const dead = meta.deadAnte && meta.deadAnte.id === seat.id ? number(meta.deadAnte.amount) : 0;
    // The jackpot is paid into the stack, but is not part of the pot.
    const jackpot = sum(list(result.badBeat?.shares).filter((share) => share.id === seat.id && !share.departed).map((share) => number(share.amount)));
    const start = number(seat.stack) - win - jackpot + invested + dead;
    const perPlayer = seat.inHand !== false && meta.anteMode === 'per-player' ? Math.min(ante, start, invested + settled) : 0;
    const bbAnte = meta.bbAnte && meta.bbAnte.id === seat.id ? number(meta.bbAnte.amount) : 0;
    const own = actions.filter((action) => action.nick === nick);
    // A bet or raise is stored as the new total of the street, a call as the chips added.
    const street = (name: string, before = 0) => own.filter((action) => (action.street ?? 'preflop') === name).reduce((bet, action) =>
      (action.action === 'bet' || action.action === 'raise' ? number(action.amount) : action.action === 'call' ? bet + number(action.amount) : bet), before);
    const later = sum(HAND_STREETS.slice(1).map((name) => street(name)));
    const hasRaised = own.some((action) => (action.street ?? 'preflop') === 'preflop' && (action.action === 'bet' || action.action === 'raise'));
    const blind = Math.min(seat === big ? bb : seat === small ? sb : 0, Math.max(0, start - perPlayer - bbAnte - dead));
    const known = Math.max(0, invested + settled - perPlayer - bbAnte - later - street('preflop'));
    // Recorded since this replay exists. Before that: the blinds, or more when the chips in the pot say so.
    // A blind is never less than its size, because a later bet may have been handed back uncalled.
    const recorded = meta.posts ? number(meta.posts.find((post) => post.id === seat.id)?.amount) : null;
    const posted = recorded ?? (hasRaised ? blind : Math.max(blind, known));
    const total = perPlayer + bbAnte + later + street('preflop', posted);
    return { key: `${seat.seat ?? index}:${nick}`, id: seat.id, nick, cards: list(seat.cards), jackpot, settled, seat: number(seat.seat), isBot: Boolean(seat.isBot), start, end: number(seat.stack), ante: perPlayer + bbAnte + dead, posted, total, invested, win };
  });
}

function repeated(cards: string[]): string[] {
  return [...new Set(cards.filter((card, index) => cards.indexOf(card) !== index))];
}

/** Whether everyone who acted is in the record: someone who left during the hand is missing, and their chips with them. */
function isWhole(hand: StoredHand, lines: Line[]): boolean {
  const names = new Set(lines.map((line) => line.nick));
  return lines.length > 0 && list(hand.actions).every((action) => names.has(String(action.nick ?? '')));
}

function check(hand: StoredHand, lines: Line[], boards: string[][], handedBack: ReadonlyMap<string, number>): Pick<HandReplay, 'checks' | 'repeatedCards'> {
  const seats = list(hand.players), result = hand.result ?? {};
  // Boards run several times share their first cards.
  const shared = boards.length > 1 ? result.shared ?? sharedCards(boards) : 0;
  const cards = [...seats.flatMap((seat) => list(seat.cards)), ...boards[0].slice(0, shared), ...boards.flatMap((board) => board.slice(shared))].map(String);
  const repeatedCards = repeated(cards);
  const whole = isWhole(hand, lines);
  const pot = number(hand.pot), dead = number(hand.meta?.deadAnte?.amount), back = sum(seats.map((seat) => number(seat.returned)));
  const paidIn = sum(lines.map((line) => line.invested)) + dead;
  const fits = lines.every((line) => line.total - (handedBack.get(line.key) ?? 0) - line.settled === line.invested);
  const hasRake = Number.isFinite(result.rake);
  const paidOut = sum(lines.map((line) => line.win)) + number(result.rake);
  return {
    repeatedCards,
    checks: {
      cards: cards.length ? !repeatedCards.length && cards.every((card) => CARD.test(card)) : null,
      bets: !whole ? null : paidIn === pot || paidIn + back === pot,
      payout: !whole || !hasRake ? null : paidOut === pot || paidOut + back === pot,
      // Without the recorded posts a straddle or a blind owed from before looks the same as a mistake.
      actions: !whole ? null : fits || (hand.meta?.posts ? false : null),
    },
  };
}

function sharedCards(boards: string[][]): number {
  const differs = boards[0].findIndex((card, index) => boards.some((board) => board[index] !== card));
  return differs === -1 ? boards[0].length : differs;
}

/** A record without the betting: how it ended, and no verdict on what cannot be checked. */
function endOnly(hand: StoredHand, board: string[], boards: string[][]): HandReplay {
  const kept = new Map(list(hand.meta?.settledSeats).map((seat) => [seat.id, list(seat.kept)]));
  const seats = list(hand.players).map((seat, index): ReplaySeat => ({
    key: `${seat.seat ?? index}:${seat.id ?? ''}`, id: seat.id, nick: String(seat.nick ?? `#${seat.id ?? index + 1}`), seat: number(seat.seat), isBot: Boolean(seat.isBot),
    cards: kept.get(seat.id) ?? list(seat.cards), stack: number(seat.stack), bet: 0, folded: Boolean(seat.folded), allIn: false, won: number(seat.win), jackpot: 0, paidIn: null,
  }));
  return { steps: [{ kind: 'result', street: 'river', board: board.length, pot: number(hand.pot), seats }], board, boards, repeatedCards: [], isReplayable: false,
    checks: { cards: null, bets: null, payout: null, actions: null } };
}

export function replayHand(hand: StoredHand): HandReplay {
  const board = Array.isArray(hand.board) ? hand.board : String(hand.board ?? '').split(' ').filter(Boolean);
  const boards = list(hand.result?.boards).length > 1 ? list(hand.result?.boards) : [board];
  if (hand.meta?.stage || list(hand.players).every((seat) => seat.totalBet === undefined)) return endOnly(hand, board, boards);
  const lines = openLines(hand), actions = list(hand.actions);
  const sitting = new Set(list(hand.players).filter((seat) => seat.inHand === false).map((seat) => String(seat.nick ?? '')));

  let pot = sum(lines.map((line) => line.ante));
  let seats: ReplaySeat[] = lines.map(({ key, id, nick, seat, isBot, cards, start, ante, posted }) => {
    const stack = start - ante - posted;
    return { key, id, nick, seat, isBot, cards, stack, bet: posted, folded: sitting.has(nick), allIn: stack <= 0 && !sitting.has(nick), won: 0, jackpot: 0, paidIn: null };
  }).sort((a, b) => a.seat - b.seat);
  let shown = 0;
  const steps: ReplayStep[] = [];
  const push = (step: Pick<ReplayStep, 'kind' | 'street'> & Partial<ReplayStep>) => {
    steps.push({ board: shown, pot: pot + sum(seats.map((seat) => seat.bet)), seats, ...step });
  };
  const change = (nick: string, next: (seat: ReplaySeat) => ReplaySeat) => { seats = seats.map((seat) => (seat.nick === nick ? next(seat) : seat)); };
  const collect = () => { pot += sum(seats.map((seat) => seat.bet)); seats = seats.map((seat) => ({ ...seat, bet: 0 })); };

  const whole = isWhole(hand, lines);
  const handedBack = new Map<string, number>();
  /** The table's rule at the end of a street: what nobody matched of the highest bet goes back, unless its owner folded. */
  const giveBack = (street: HandStreet) => {
    const [top, next] = [...seats].sort((a, b) => b.bet - a.bet);
    if (!next || top.folded) return;
    const line = lines.find((item) => item.key === top.key)!, before = handedBack.get(top.key) ?? 0;
    // The bet that matched it may belong to someone the record lacks.
    const amount = whole ? top.bet - next.bet : Math.min(top.bet - next.bet, line.total - before - line.settled - line.invested);
    if (amount <= 0) return;
    handedBack.set(top.key, before + amount);
    change(top.nick, (seat) => ({ ...seat, bet: seat.bet - amount, stack: seat.stack + amount, allIn: false }));
    push({ kind: 'returned', street, nick: top.nick, amount });
  };

  push({ kind: 'posts', street: 'preflop' });
  let last: HandStreet = 'preflop';
  for (const street of HAND_STREETS) {
    const own = actions.filter((action) => (action.street ?? 'preflop') === street);
    if (street !== 'preflop') {
      if (board.length < STREET_BOARD_CARDS[street]) break;
      collect();
      shown = STREET_BOARD_CARDS[street];
      push({ kind: 'deal', street });
    }
    last = street;
    for (const { nick = '', action = '', amount } of own) {
      change(nick, (seat) => {
        if (action === 'fold') return { ...seat, folded: true };
        const bet = action === 'bet' || action === 'raise' ? number(amount) : action === 'call' ? seat.bet + number(amount) : seat.bet;
        const stack = seat.stack - (bet - seat.bet);
        return { ...seat, bet, stack, allIn: stack <= 0 };
      });
      push({ kind: 'action', street, nick, action, amount: number(amount) });
    }
    giveBack(street);
  }
  collect();
  for (const { nick, settled } of lines.filter((line) => line.settled > 0)) {
    pot -= settled;
    change(nick, (seat) => ({ ...seat, stack: seat.stack + settled, allIn: false }));
    push({ kind: 'returned', street: last, nick, amount: settled });
  }
  const ends = new Map(lines.map((line) => [line.key, line]));
  seats = seats.map((seat) => { const { end, win, jackpot, invested } = ends.get(seat.key)!; return { ...seat, stack: end, won: win, jackpot, paidIn: invested }; });
  push({ kind: 'result', street: last });
  return { steps, board, boards, isReplayable: true, ...check(hand, lines, boards, handedBack) };
}
