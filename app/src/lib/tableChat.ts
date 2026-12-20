// Table chat state (P0 slice C3). Pure and import-free so Node can test it directly.

export const CHAT_MAX_CHARS = 280;
export const CHAT_HISTORY_LIMIT = 50;
/** The live counter appears once fewer than this many characters remain. */
export const CHAT_COUNTER_FROM = 40;
export const SEAT_REACTION_MS = 4000;
export const SEAT_BUBBLE_MS = 4500;

export type ReactionId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
export type Reaction = { id: ReactionId; label: string };

// Mirrors the server allowlist in server/chat.js (IDs 1-12, sticker-sheet order).
const REACTION_LABELS = [
  'Angry', 'Thinking', 'Laughing', 'Nice hand', 'Clap', 'Crying',
  'Shocked', 'Cool', 'Fish', 'Shark', 'On fire', 'Ship it',
] as const;
export const REACTIONS: readonly Reaction[] = Object.freeze(
  REACTION_LABELS.map((label, i) => Object.freeze({ id: (i + 1) as ReactionId, label })),
);

export function reactionById(id: unknown): Reaction | null {
  return REACTIONS.find((r) => r.id === id) || null;
}

/** `dealer` lines are the C4 dealer log — a OpenPlayers extra, not native parity. */
export type ChatKind = 'chat' | 'reaction' | 'dealer';
/** Panel filter: Players shows only what players wrote; All adds the dealer log (bets and wins). */
export type ChatView = 'players' | 'all';
export const DEALER_NICK = 'Dealer';

export type ChatLine = {
  id: string;
  kind: ChatKind;
  userId: number;
  nick: string;
  text: string;
  reactionId?: ReactionId;
  at: number;
};

export type ChatState = {
  lines: readonly ChatLine[];
  unread: number;
  open: boolean;
};

export type ChatAction =
  | { type: 'append'; line: ChatLine; own?: boolean }
  | { type: 'history'; lines: readonly ChatLine[] }
  | { type: 'open' }
  | { type: 'close' };

export const INITIAL_CHAT: ChatState = Object.freeze({ lines: Object.freeze([]), unread: 0, open: false });

const byTime = (a: ChatLine, b: ChatLine) => a.at - b.at;

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'append': {
      if (state.lines.some((l) => l.id === action.line.id)) return state;
      const lines = [...state.lines, action.line].slice(-CHAT_HISTORY_LIMIT);
      // Dealer lines are opt-in, so they never raise the Chat badge.
      const quiet = state.open || action.own || isDealerLine(action.line);
      const unread = quiet ? state.unread : state.unread + 1;
      return { ...state, lines, unread };
    }
    case 'history': {
      // A rejoin replays the server buffer: keep one copy of each line, oldest first.
      const known = new Set(state.lines.map((l) => l.id));
      const fresh = action.lines.filter((l) => !known.has(l.id));
      if (!fresh.length) return state;
      const lines = [...state.lines, ...fresh].sort(byTime).slice(-CHAT_HISTORY_LIMIT);
      return { ...state, lines };
    }
    case 'open':
      return state.open && state.unread === 0 ? state : { ...state, open: true, unread: 0 };
    case 'close':
      return state.open ? { ...state, open: false } : state;
    default:
      return state;
  }
}

/** A player's name and words stay as typed. The dealer's name and lines are the app's own text and follow the language. */
export function typedByPlayer(line: Pick<ChatLine, 'kind'>): boolean {
  return line.kind !== 'dealer';
}

/** Server `chat` event or `chat_history` row → a chat line. Null for malformed input. */
export function chatLineFrom(raw: any): ChatLine | null {
  if (!raw || typeof raw.message !== 'string' || raw.id == null) return null;
  const dealer = raw.kind === 'dealer';
  return {
    id: `c:${raw.id}`,
    kind: dealer ? 'dealer' : 'chat',
    userId: dealer ? 0 : Number(raw.userId) || 0,
    nick: dealer ? DEALER_NICK : String(raw.nick || 'Player'),
    text: raw.message,
    at: Number(raw.at) || 0,
  };
}

/** Server `emote` event (reaction broadcast) → a log line. Null for unknown reactions. */
export function reactionLineFrom(raw: any): ChatLine | null {
  const reaction = reactionById(raw?.reactionId);
  if (!reaction) return null;
  const userId = Number(raw.userId) || 0;
  const at = Number(raw.at) || 0;
  return {
    id: `r:${userId}:${at}`,
    kind: 'reaction',
    userId,
    nick: String(raw.nick || 'Player'),
    text: reaction.label,
    reactionId: reaction.id,
    at,
  };
}

/** Characters left, shown only near the limit; null hides the counter. */
export function chatCounter(text: string): number | null {
  const left = CHAT_MAX_CHARS - [...text].length;
  return left < CHAT_COUNTER_FROM ? left : null;
}

export type SenderRole = 'self' | 'other' | 'system';
export function senderRole(line: Pick<ChatLine, 'userId'> & Partial<Pick<ChatLine, 'kind'>>, selfId: number | null | undefined): SenderRole {
  if (line.kind === 'dealer') return 'system';
  return selfId != null && line.userId === selfId ? 'self' : 'other';
}

export function isDealerLine(line: Pick<ChatLine, 'kind'>): boolean {
  return line.kind === 'dealer';
}

/** Lines visible in a panel view: Chat shows players' chat and reactions, Dealer shows the log. */
export function linesForView(lines: readonly ChatLine[], view: ChatView): readonly ChatLine[] {
  return view === 'all' ? lines : lines.filter((l) => !isDealerLine(l));
}

/** Class names for a log line; dealer lines use the muted system style. */
export function chatLineClass(line: Pick<ChatLine, 'kind'>, active = false): string {
  const system = isDealerLine(line) ? ' tchat-system' : '';
  return `tchat-line tchat-${line.kind}${system}${active ? ' active' : ''}`;
}
