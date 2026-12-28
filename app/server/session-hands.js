// SPDX-License-Identifier: AGPL-3.0-only
// The hands a player sat in during this session at a table, with what each one cost and paid.
import { handForViewer } from './hand-history.js';
import { isRushGame, RUSH_GAMES } from './validate.js';

/** An hour without a hand ends a cash session. A tournament is one session from first to last hand. */
export const SESSION_GAP_MS = 60 * 60 * 1000;
export const SESSION_HAND_LIMIT = 500;
const RUSH_LOOKBACK_MS = 12 * SESSION_GAP_MS;

const COLUMNS = 'id,hand_no,table_id,table_name,game,players,board,pot,result,meta,created_at';
const timeOf = (row) => Date.parse(`${String(row.created_at).replace(' ', 'T')}Z`);
const chipsOf = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
/** Equal shares differ by at most the odd chip of each pot and board. */
const ODD_CHIPS = 10;
const sameShare = (a, b) => Math.abs(a - b) <= ODD_CHIPS;
/** Equal amounts from different pots are two wins. Hands run more than once do not record the pot, so only the amount counts there. */
const splitTogether = (a, b) => sameShare(a.amount, b.amount)
  && (!a.pots.size || !b.pots.size || [...a.pots].some((pot) => b.pots.has(pot)));

function winningsById(result) {
  const totals = new Map();
  for (const w of Array.isArray(result?.winners) ? result.winners : []) {
    if (!w || w.id == null) continue;
    const known = totals.get(w.id) || { amount: 0, pots: new Set() };
    totals.set(w.id, {
      amount: known.amount + chipsOf(w.amount),
      pots: Number.isInteger(w.potIndex) ? new Set([...known.pots, w.potIndex]) : known.pots,
    });
  }
  return totals;
}

/** 'free' is a hand folded before any chips went in: it was neither won nor lost. */
function outcomeOf(net, put, mine, others) {
  if (mine?.amount > 0 && others.some((other) => splitTogether(mine, other))) return 'tie';
  if (net > 0) return 'won';
  if (net < 0) return 'lost';
  return put > 0 ? 'tie' : 'free';
}

const metaOf = (row) => { try { return JSON.parse(row.meta || '{}') || {}; } catch { return {}; } };
/** A big-blind ante is taken from the stack but kept apart from the player's bets. */
const deadAnteOf = (row, userId) => {
  const { deadAnte } = metaOf(row);
  return deadAnte?.id === userId ? Math.max(0, chipsOf(deadAnte.amount)) : 0;
};

/** One hand as the session window shows it, or null when the player was not dealt in. */
export function sessionHand(row, userId) {
  const hand = handForViewer(row, userId);
  const me = hand?.players.find((p) => p.id === userId);
  if (!me || me.inHand !== true || !me.cards.length) return null;
  const winnings = winningsById(hand.result);
  const mine = winnings.get(userId);
  const won = mine?.amount || 0;
  const put = Math.max(0, chipsOf(me.totalBet)) + deadAnteOf(row, userId);
  const others = [...winnings].filter(([id]) => id !== userId).map(([, share]) => share);
  return {
    id: hand.id, handNo: hand.handNo, tableId: hand.tableId, at: timeOf(row), cards: me.cards,
    board: String(hand.board || '').split(' ').filter(Boolean), put, won, net: won - put,
    outcome: outcomeOf(won - put, put, mine, others),
  };
}

const bigBlindOf = (row) => metaOf(row).blinds?.bb ?? null;

export function createSessionHands(db) {
  const byTable = db.prepare(`SELECT ${COLUMNS} FROM hands WHERE table_id = ? AND id > ? ORDER BY id DESC`);
  const byTournament = db.prepare(`SELECT ${COLUMNS} FROM hands WHERE tournament_id = ? AND id > ? AND instr(players, ?) > 0 ORDER BY id DESC`);
  // Fast-fold players change table almost every hand, so their session follows the game and stake.
  const byRushGame = db.prepare(`SELECT ${COLUMNS} FROM hands WHERE game IN (${RUSH_GAMES.map((g) => `'${g}'`).join(',')}) AND game = ? AND id > ? AND created_at >= ? AND instr(players, ?) > 0 ORDER BY id DESC`);

  function rowsFor({ tableId, tournamentId, game, bb }, userId, after, now) {
    const mine = `"id":${userId},`;
    if (tournamentId) return byTournament.iterate(tournamentId, after, mine);
    if (!isRushGame(game)) return byTable.iterate(tableId, after);
    const since = new Date(now - RUSH_LOOKBACK_MS).toISOString().replace('T', ' ').slice(0, 19);
    return byRushGame.iterate(game, after, since, mine).filter((row) => bigBlindOf(row) === bb);
  }

  /** Newest first. `after` returns only hands saved after that id. */
  return function list(table, userId, { after = 0, now = Date.now() } = {}) {
    const hands = [];
    let last = now;
    for (const row of rowsFor(table, userId, after, now)) {
      const at = timeOf(row);
      if (!table.tournamentId && last - at > SESSION_GAP_MS) break;
      const hand = String(row.players).includes(`"id":${userId},`) ? sessionHand(row, userId) : null;
      if (!hand) continue;
      hands.push(hand);
      last = at;
      if (hands.length >= SESSION_HAND_LIMIT) break;
    }
    return hands;
  };
}
