// Table chat and reactions (P0 slice C1).
// Validation and the ring buffer are pure; the service wires them to the database and
// the table sockets so index.js only delegates.

import { writeWithoutWaiting } from './write-groups.js';

export const CHAT_MAX_CHARS = 280;
export const CHAT_HISTORY_LIMIT = 50;
export const CHAT_SENDER_INTERVAL_MS = 1000;
/** C4 dealer log (OpenPlayers extra, not native parity): system lines share the chat buffer. */
export const DEALER_NICK = 'Dealer';
export const DEALER_KEYS_LIMIT = 500;

// Reaction allowlist: integer IDs 1-12 in sticker-sheet order (IDs 1-3 are the Codex originals).
// `glyph` keeps older clients' emoji rendering working; new clients show the sticker art.
const REACTION_LIST = [
  [1, 'Angry', '😠'], [2, 'Thinking', '🤔'], [3, 'Laughing', '😂'], [4, 'Nice hand', '👍'],
  [5, 'Clap', '👏'], [6, 'Crying', '😢'], [7, 'Shocked', '😱'], [8, 'Cool', '😎'],
  [9, 'Fish', '🐟'], [10, 'Shark', '🦈'], [11, 'On fire', '🔥'], [12, 'Ship it', '💰'],
];
export const REACTIONS = Object.freeze(Object.fromEntries(
  REACTION_LIST.map(([id, label, glyph]) => [id, Object.freeze({ id, label, glyph })]),
));

// Legacy `emote` frames carry a glyph; map the ones that match a reaction, drop the rest.
const LEGACY_EMOTES = Object.freeze({
  '😠': 1, '😡': 1, '🤬': 1, '😤': 1,
  '👂': 2, '🎧': 2, '🤔': 2,
  '😂': 3, '🤣': 3, '😆': 3, '😄': 3,
  '👍': 4, '👏': 5, '😢': 6, '😭': 6, '😱': 7, '😮': 7, '😎': 8,
  '🐟': 9, '🐠': 9, '🦈': 10, '🔥': 11, '💰': 12, '🚢': 12,
});

// C0 (Cc) controls, plus bidi overrides/isolates that can visually reorder a line.
const LINE_BREAKS = /[\t\n\r\v\f]+/g;
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F‎‏‪-‮⁦-⁩]/g;

/**
 * @param {unknown} text
 * @returns {{ ok: true, text: string } | { ok: false, error: string }}
 */
export function validateChat(text) {
  if (typeof text !== 'string') return { ok: false, error: 'Message must be text' };
  const clean = text.replace(LINE_BREAKS, ' ').replace(CONTROL_CHARS, '').trim();
  const length = [...clean].length;
  if (length === 0) return { ok: false, error: 'Message is empty' };
  if (length > CHAT_MAX_CHARS) return { ok: false, error: `Message is longer than ${CHAT_MAX_CHARS} characters` };
  return { ok: true, text: clean };
}

/**
 * Only a real integer in the allowlist passes: "1", 1.5, null, [1] and {} are all rejected.
 * @param {unknown} id
 * @returns {{ ok: true, reaction: { id: number, label: string, glyph: string } } | { ok: false, error: string }}
 */
export function validateReaction(id) {
  if (typeof id !== 'number' || !Number.isInteger(id) || !Object.hasOwn(REACTIONS, id)) {
    return { ok: false, error: 'Unknown reaction' };
  }
  return { ok: true, reaction: REACTIONS[id] };
}

/** @param {unknown} emote @returns {number | null} */
export function reactionIdForEmote(emote) {
  if (typeof emote !== 'string') return null;
  return Object.hasOwn(LEGACY_EMOTES, emote) ? LEGACY_EMOTES[emote] : null;
}

/** Ring buffer append: returns a new array holding the latest `limit` lines. */
export function appendLine(buffer, line, limit = CHAT_HISTORY_LIMIT) {
  return [...buffer, line].slice(-limit);
}

/**
 * One slot per sender: a send inside the interval is refused, and a sender's
 * clock never moves another sender's.
 */
export function createSenderLimiter({ intervalMs = CHAT_SENDER_INTERVAL_MS } = {}) {
  const lastSent = new Map();
  return {
    tryAcquire(key, now = Date.now()) {
      const last = lastSent.get(key);
      if (last !== undefined && now - last < intervalMs) return false;
      lastSent.set(key, now);
      return true;
    },
  };
}

export const tableChannel = (tableId) => `table:${tableId}`;

/** Per-table history: in-memory ring buffer, persisted to `chat_messages`, loaded lazily. */
export function createChatStore(db, { limit = CHAT_HISTORY_LIMIT } = {}) {
  const buffers = new Map();
  const load = (tableId) => db.prepare(
    "SELECT id, user_id, nick, message, COALESCE(kind, 'chat') AS kind, created_at FROM chat_messages WHERE channel = ? ORDER BY id DESC LIMIT ?",
  ).all(tableChannel(tableId), limit).reverse().map((r) => Object.freeze({
    id: r.id, userId: r.user_id, nick: r.nick, message: r.message, kind: r.kind, at: Date.parse(`${r.created_at}Z`) || 0,
  }));
  const history = (tableId) => {
    if (!buffers.has(tableId)) buffers.set(tableId, load(tableId));
    return buffers.get(tableId);
  };
  return {
    history,
    append(tableId, { userId, nick, message, kind = 'chat', at = Date.now() }) {
      const prior = history(tableId);
      const insert = () => db.prepare('INSERT INTO chat_messages (user_id,nick,table_id,channel,message,kind) VALUES (?,?,?,?,?,?)')
        .run(userId, nick, tableId, tableChannel(tableId), message, kind);
      // The dealer writes a line for every bet, call, check and fold: play must not wait for the disk each time.
      const info = kind === 'dealer' ? writeWithoutWaiting(db, insert) : insert();
      const line = Object.freeze({ id: Number(info.lastInsertRowid), userId, nick, message, kind, at });
      buffers.set(tableId, appendLine(prior, line, limit));
      return line;
    },
    /** Drop a table's cached history so the next read reloads it (after an admin delete). */
    forget(tableId) {
      buffers.delete(tableId);
    },
  };
}

/** Dealer start line for a hand. */
export function dealerStartText(handNo) {
  return `Hand #${Number(handNo) || 0} started`;
}

/**
 * Dealer result line from a saved hand summary: one clause per winner, split pots
 * (run it twice, side pots) summed per player. Null when nobody won.
 * @param {{ winners?: Array<{ id: unknown, nick?: string, amount?: number, hand?: string | null }> } | null | undefined} result
 */
/** Tournament/Spin stacks and organizer Cash Chips are whole chips; demo cash uses cents. */
function dealerAmount(amount, table) {
  if (table?.tournament || table?.spin || table?.cfg?.chip_economy) {
    return `${(Number(amount) || 0).toLocaleString('en-US')} chips`;
  }
  const n = (Number(amount) || 0) / 100;
  // Cash tables run on Play Money, which never carries a currency sign.
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const ACTION_TEXT = {
  check: () => 'checks',
  fold: () => 'folds',
  call: (a, table) => `calls ${dealerAmount(a, table)}`,
  bet: (a, table) => `bets ${dealerAmount(a, table)}`,
  raise: (a, table) => `raises to ${dealerAmount(a, table)}`,
};

/** Dealer line for one bet or fold, or null for anything that is not a betting action. */
export function dealerActionText(nick, evt, table) {
  const say = ACTION_TEXT[evt?.action];
  if (!say) return null;
  return `${String(nick || 'Player')} ${say(evt.amount, table)}${evt.allIn ? ' and is all in' : ''}`;
}

/** Run it 2-3 times: one dealer line per board, naming that board's winners. */
export function dealerBoardTexts(result, table) {
  if (!Array.isArray(result?.byBoard) || result.byBoard.length < 2) return [];
  return result.byBoard.map((winners, b) => `Board ${b + 1}: ${winners
    .map((w) => `${String(w.nick || 'Player')} wins ${dealerAmount(w.amount, table)}${w.hand ? ` with ${w.hand}` : ''}`)
    .join('; ')}`);
}

export function dealerResultText(result, table) {
  const totals = new Map();
  for (const w of result?.winners || []) {
    const prior = totals.get(w.id) || { nick: String(w.nick || 'Player'), amount: 0, hands: [] };
    const hands = w.hand && !prior.hands.includes(w.hand) ? [...prior.hands, w.hand] : prior.hands;
    totals.set(w.id, { ...prior, amount: prior.amount + (Number(w.amount) || 0), hands });
  }
  if (!totals.size) return null;
  return [...totals.values()]
    .map((w) => `${w.nick} wins ${dealerAmount(w.amount, table)}${w.hands.length ? ` with ${w.hands.join(' / ')}` : ''}`)
    .join('; ');
}

const TOO_FAST = 'You are sending messages too quickly';
const OBSERVER_READ_ONLY = 'Observers cannot chat at this table';

/**
 * Socket-facing chat service. `getEntry(tableId)` returns the live table entry
 * ({ table, clients }) or undefined.
 */
export function createChatService({ db, getEntry, store = createChatStore(db), limiter = createSenderLimiter() }) {
  const send = (ws, frame) => { if (ws.readyState === 1) ws.send(JSON.stringify(frame)); };
  const broadcast = (entry, event) => { for (const client of entry.clients) send(client, { type: 'event', event }); };
  const isMuted = (tableId, userId) => {
    const user = db.prepare('SELECT chat_muted FROM users WHERE id = ?').get(userId);
    if (user?.chat_muted) return true;
    return !!db.prepare('SELECT 1 FROM table_mutes WHERE table_id = ? AND user_id = ?').get(tableId, userId);
  };

  // Shared gate for every outgoing chat/reaction frame. Returns the entry or null (already answered).
  function admit(ws, tableId) {
    const entry = getEntry(tableId);
    if (!entry || !ws.userId) return null;
    if (!entry.table.seatOf(ws.userId)) { send(ws, { type: 'error', error: OBSERVER_READ_ONLY }); return null; }
    if (isMuted(tableId, ws.userId)) return null; // muted: dropped silently, as before
    return entry;
  }

  function postChat(ws, msg) {
    const entry = admit(ws, msg.tableId);
    if (!entry) return;
    const checked = validateChat(msg.message);
    if (!checked.ok) return send(ws, { type: 'error', error: checked.error });
    if (!limiter.tryAcquire(ws.userId)) return send(ws, { type: 'error', error: TOO_FAST });
    const line = store.append(msg.tableId, { userId: ws.userId, nick: ws.nick, message: checked.text });
    broadcast(entry, { type: 'chat', kind: 'chat', id: line.id, nick: line.nick, userId: line.userId, message: line.message, at: line.at });
  }

  // Dealer keys already written; bounded so a long-running table cannot grow it forever.
  let dealerKeys = [];
  /**
   * Append a dealer line (C4, OpenPlayers extra). Never touches the sender limiter, and a
   * repeated `key` (hand id + phase) for the same table is a no-op.
   * @returns the stored line, or null when skipped (duplicate or empty text).
   */
  function addSystemLine(tableId, text, { key } = {}) {
    const dedupe = key == null ? null : `${tableId}|${key}`;
    if (dedupe && dealerKeys.includes(dedupe)) return null;
    const checked = validateChat(text);
    if (!checked.ok) return null;
    if (dedupe) dealerKeys = [...dealerKeys, dedupe].slice(-DEALER_KEYS_LIMIT);
    const line = store.append(tableId, { userId: null, nick: DEALER_NICK, message: checked.text, kind: 'dealer' });
    const entry = getEntry(tableId);
    if (entry) broadcast(entry, { type: 'chat', kind: 'dealer', id: line.id, nick: line.nick, userId: null, message: line.message, at: line.at });
    return line;
  }

  function postReaction(ws, tableId, reactionId) {
    const entry = admit(ws, tableId);
    if (!entry) return;
    const checked = validateReaction(reactionId);
    if (!checked.ok) return send(ws, { type: 'error', error: checked.error });
    if (!limiter.tryAcquire(ws.userId)) return send(ws, { type: 'error', error: TOO_FAST });
    const { id, label, glyph } = checked.reaction;
    // Event type stays `emote` so the current client keeps rendering it.
    broadcast(entry, { type: 'emote', reactionId: id, label, emote: glyph, nick: ws.nick, userId: ws.userId, at: Date.now() });
  }

  return {
    addSystemLine,
    handleFrame(ws, msg) {
      if (msg.type === 'chat') return postChat(ws, msg);
      if (msg.type === 'reaction') return postReaction(ws, msg.tableId, msg.id);
      if (msg.type === 'emote') {
        const id = reactionIdForEmote(msg.emote);
        if (id === null) return undefined; // legacy glyph without a reaction: dropped
        return postReaction(ws, msg.tableId, id);
      }
      return undefined;
    },
    sendHistory(ws, tableId) {
      send(ws, { type: 'chat_history', tableId, lines: store.history(tableId) });
    },
  };
}
