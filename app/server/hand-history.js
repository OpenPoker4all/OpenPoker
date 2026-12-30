import {flipHistoryPot} from './flip.js';
// Per-viewer projection of a stored hand: a player only ever sees cards they were entitled to see.

function parseJson(text, fallback) {
  try { return JSON.parse(text || '') ?? fallback; } catch { return fallback; }
}

const isChipAmount = (value) => Number.isInteger(value) && value >= 0;
const isSeatIndex = (value) => Number.isInteger(value) && value >= 0;

/** Labels for the seats after the big blind, UTG first and CO last, keyed by how many there are. */
const MIDDLE_POSITIONS = [
  [],
  ['CO'],
  ['UTG', 'CO'],
  ['UTG', 'HJ', 'CO'],
  ['UTG', 'MP', 'HJ', 'CO'],
  ['UTG', 'UTG+1', 'MP', 'HJ', 'CO'],
  ['UTG', 'UTG+1', 'UTG+2', 'MP', 'HJ', 'CO'],
];

/** Position names in clockwise order from the button, or null when the size is unlabelled. */
function positionNames(count) {
  if (count < 2) return [];
  if (count === 2) return ['BTN/SB', 'BB'];
  const middle = MIDDLE_POSITIONS[count - 3];
  return middle ? ['BTN', 'SB', 'BB', ...middle] : null;
}

/**
 * Seat → position label for the players dealt into a hand. Labels run clockwise from the
 * button seat, so sparse seating and heads-up (button = small blind) are handled.
 * A missing or invalid button yields no labels at all, which is how older hands look.
 * @param {object[]} players stored hand players (`seat`, `inHand`)
 * @param {number | null} button stored dealer button seat
 * @returns {Map<number, string>}
 */
export function seatPositions(players, button) {
  const labels = new Map();
  if (!isSeatIndex(button)) return labels;
  const dealt = (Array.isArray(players) ? players : [])
    .filter((p) => p && p.inHand === true && isSeatIndex(p.seat));
  const names = positionNames(dealt.length);
  if (!names) return labels;
  const span = Math.max(button, ...dealt.map((p) => p.seat)) + 1;
  const clockwise = (seat) => (seat - button + span) % span;
  [...dealt]
    .sort((a, b) => clockwise(a.seat) - clockwise(b.seat))
    .forEach((p, i) => labels.set(p.seat, names[i]));
  return labels;
}

/** Button and blinds as stored at deal time; anything malformed is treated as absent. */
function storedTableMeta(text) {
  const meta = parseJson(text, {}) || {};
  const button = isSeatIndex(meta.button) ? meta.button : null;
  const blinds = meta.blinds && isChipAmount(meta.blinds.sb) && isChipAmount(meta.blinds.bb) && isChipAmount(meta.blinds.ante)
    ? { sb: meta.blinds.sb, bb: meta.blinds.bb, ante: meta.blinds.ante }
    : null;
  return { button, blinds };
}

// Legacy "showed" also meant one card was flashed. Only a showdown winner
// independently establishes full disclosure on those rows.
export function disclosedCards(player, result = {}) {
  const cards = Array.isArray(player.cards) ? player.cards : [];
  if (Array.isArray(player.shownIndices)) return cards.filter((_, i) => player.shownIndices.includes(i));
  if (player.folded || player.showed === false || result.reason !== 'showdown') return [];
  const won = Array.isArray(result.winners) && result.winners.some(w =>
    (isSeatIndex(player.seat) && w.seat === player.seat) || (player.id != null && w.id === player.id));
  return won ? cards : [];
}

/** Drops the cards of any showdown entry whose seat is not revealed to this viewer, and the name of a mucked hand. */
function projectResult(result, visibleSeats) {
  const hidden = (entry) => Array.isArray(entry.cards) && !visibleSeats.has(entry.seat);
  // The table announces what a winner won with, so only the losing entries lose the name as well.
  const withCards = (entry) => (hidden(entry) ? { ...entry, cards: [] } : entry);
  const winnerSeats = new Set((Array.isArray(result.winners) ? result.winners : []).map((w) => w.seat));
  const withHand = (entry) => (hidden(entry) && !winnerSeats.has(entry.seat) ? { ...entry, cards: [], hand: null } : withCards(entry));
  return {
    ...result,
    ...(Array.isArray(result.winners) ? { winners: result.winners.map(withCards) } : {}),
    ...(Array.isArray(result.hands) ? { hands: result.hands.map(withHand) } : {}),
  };
}

/**
 * @param {object} row a row from the `hands` table
 * @param {number} viewerId
 * @returns {object | null} the hand as the viewer may see it, or null when they did not play it
 */
export function handForViewer(row, viewerId) {
  const players = parseJson(row.players, []);
  const me = players.find((p) => p.id === viewerId);
  if (!me) return null;
  const result = parseJson(row.result, {}) || {};
  const visible = players.map(p => p.id === viewerId ? (p.cards || []) : disclosedCards(p, result));
  const visibleSeats = new Set(players.filter((p, i) => isSeatIndex(p.seat) && visible[i].length && visible[i].length === p.cards.length).map(p => p.seat));
  const { button, blinds } = storedTableMeta(row.meta);
  const positions = seatPositions(players, button);
  return {
    id: row.id, handNo: row.hand_no, tableId: row.table_id, tableName: row.table_name, game: row.game,
    board: row.board, pot: flipHistoryPot(row.pot, result, parseJson(row.meta, {})), result: projectResult(result, visibleSeats),
    button, blinds,
    players: players.map((p, i) => ({
      ...p,
      cards: visible[i],
      position: positions.get(p.seat) ?? null,
    })),
    heroCards: (me.cards || []).join(' '),
    actions: parseJson(row.actions, []),
    created_at: row.created_at,
    // Event and organizer chips are whole; everything else is Play Money in hundredths.
    wholeChips: Boolean(row.whole_chips || row.tournament_id != null || parseJson(row.meta, {})?.wholeChips),
  };
}
