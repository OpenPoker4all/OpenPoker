// OpenPlayers.TV on the home page: the hands being played right now, small enough to poll.
// tvView() trims a watcher's snapshot (table.snapshotFor(null)) to what a tile draws; it never
// adds anything a watcher at the table could not already see. pickTvTables() chooses which live
// tables fill the row.

export const TV_SLOTS = 4;

const CARD = /^(?:[2-9TJQKA][shdc]|\?\?)$/;
const PRESET_AVATAR = /^\/assets\/avatars\/[\w-]+\.(?:jpg|webp|png)$/;

function publicCards(cards) {
  return (cards || []).map((c) => (CARD.test(String(c)) ? String(c) : '??'));
}

function tvSeat(p) {
  if (!p || p.empty) return { seat: p?.seat ?? 0, empty: true };
  return {
    seat: p.seat,
    nick: String(p.nick || ''),
    avatar: PRESET_AVATAR.test(String(p.avatar || '')) ? p.avatar : '',
    country: String(p.country || ''),
    stack: Number(p.stack) || 0,
    bet: Number(p.bet) || 0,
    folded: !!p.folded,
    allIn: !!p.allIn,
    inHand: !!p.inHand,
    sittingOut: !!p.sittingOut,
    cards: publicCards(p.cards),
    lastAction: p.lastAction ? String(p.lastAction) : null,
    winAmount: Number(p.winAmount) || 0,
  };
}

/** One tile's worth of a table: blinds, street, board, pot, whose turn and the seats. */
export function tvView(state, { kind = 'cash', event = null } = {}) {
  return {
    id: state.id,
    name: state.name,
    kind,
    event,
    game: state.game,
    sb: state.sb,
    bb: state.bb,
    ante: state.ante || 0,
    seats: state.seats,
    handNo: state.handNo || 0,
    street: state.street,
    board: publicCards(state.board),
    pot: Number(state.pot) || 0,
    button: state.button ?? null,
    // The snapshot names the acting player by id; a tile only needs their seat.
    actor: state.actor == null ? null : (state.players || []).find((p) => !p.empty && p.id === state.actor)?.seat ?? null,
    players: (state.players || []).map(tvSeat),
  };
}

/**
 * The tables to show: hands in progress first, then the fullest; at most one table per
 * tournament, so one event does not fill the whole row. Candidates need two players.
 */
export function pickTvTables(candidates, slots = TV_SLOTS) {
  const ranked = candidates
    .filter((c) => c.live && c.players >= 2)
    .sort((a, b) => Number(b.inHand) - Number(a.inHand) || b.players - a.players);
  const events = new Set();
  const picked = [];
  for (const c of ranked) {
    if (picked.length >= slots) break;
    if (c.tournamentId) {
      if (events.has(c.tournamentId)) continue;
      events.add(c.tournamentId);
    }
    picked.push(c);
  }
  return picked;
}
