// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Find any recorded hand.
 *
 *   GET /api/admin/hands?player=&table=&tournament=&game=&from=&to=&minPot=&before=&limit=50
 *
 * Every filter is optional and they combine with AND. Newest first; `before` is a row id for the
 * next, older page. The list never carries private cards: opening one hand does, and is recorded.
 *
 * hand_players says which people sat in which hand, so one player's hands are found without
 * reading every hand. Triggers keep it right for each new or pruned hand, whichever code writes
 * it. Hands saved before it existed are added in small steps by backfill().
 */
import { searchAside } from './database-files.js';

const ROUTE = '/api/admin/hands';
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_TEXT = 120;
const BACKFILL_ROWS = 1000;

const seatsOf = (row) => `json_each(CASE WHEN json_valid(${row}.players) THEN ${row}.players ELSE '[]' END) j`;
const IS_PERSON = `CASE WHEN j.type='object' THEN typeof(json_extract(j.value,'$.id'))='integer'
  AND json_extract(j.value,'$.id') > 0 AND COALESCE(json_extract(j.value,'$.isBot'),0) <> 1 ELSE 0 END`;

export function ensureHandIndex(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS hand_players (
      user_id INTEGER NOT NULL, hand_row INTEGER NOT NULL, PRIMARY KEY (user_id, hand_row)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_hand_players_hand ON hand_players(hand_row);
    CREATE INDEX IF NOT EXISTS idx_hands_hand_id ON hands(hand_id);
    CREATE TABLE IF NOT EXISTS hand_players_progress (id INTEGER PRIMARY KEY CHECK (id = 1), next_row INTEGER NOT NULL);
    INSERT OR IGNORE INTO hand_players_progress (id, next_row) SELECT 1, COALESCE(MAX(id), 0) FROM hands;
    CREATE TRIGGER IF NOT EXISTS hand_players_added AFTER INSERT ON hands
    BEGIN INSERT OR IGNORE INTO hand_players (user_id, hand_row) 
      SELECT DISTINCT json_extract(j.value,'$.id'), NEW.id FROM ${seatsOf('NEW')} WHERE ${IS_PERSON}; END;
    CREATE TRIGGER IF NOT EXISTS hand_players_removed AFTER DELETE ON hands
    BEGIN DELETE FROM hand_players WHERE hand_row = OLD.id; END;`);
}

/** Index one step of older hands. Returns the newest row id still to look at (0 when finished). */
export function backfillHandIndex(db, rows = BACKFILL_ROWS) {
  const { next_row: top } = db.prepare('SELECT next_row FROM hand_players_progress WHERE id = 1').get();
  if (top <= 0) return 0;
  // Steps count hands, not ids: pruned bot hands leave long gaps between ids.
  const bottom = db.prepare('SELECT id FROM hands WHERE id <= ? ORDER BY id DESC LIMIT 1 OFFSET ?').get(top, rows)?.id ?? 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`INSERT OR IGNORE INTO hand_players (user_id, hand_row)
      SELECT DISTINCT json_extract(j.value,'$.id'), h.id
      FROM hands h, ${seatsOf('h')} WHERE h.id > ? AND h.id <= ? AND ${IS_PERSON}`).run(bottom, top);
    db.prepare('UPDATE hand_players_progress SET next_row = ? WHERE id = 1').run(bottom);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return bottom;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const parseJson = (value, fallback) => { try { return JSON.parse(value) ?? fallback; } catch { return fallback; } };
const nextDay = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const isDay = (value) => DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/** `{ filters }` or `{ error }`. A filter that cannot be understood is refused, never ignored. */
export function parseHandsQuery(params) {
  const raw = Object.fromEntries(['player', 'table', 'tournament', 'game', 'from', 'to', 'minPot', 'before', 'limit']
    .map((key) => [key, (params.get(key) ?? '').trim()]));
  const tooLong = Object.keys(raw).find((key) => raw[key].length > MAX_TEXT);
  if (tooLong) return { error: `${tooLong} is too long` };
  const number = {};
  for (const key of ['minPot', 'before', 'limit']) {
    if (!raw[key]) { number[key] = null; continue; }
    number[key] = Number(raw[key]);
    if (!Number.isSafeInteger(number[key]) || number[key] < 1) return { error: `${key} must be a positive whole number` };
  }
  for (const key of ['from', 'to']) if (raw[key] && !isDay(raw[key])) return { error: `${key} must be a date like 2026-12-28` };
  return { filters: { ...raw, minPot: number.minPot, before: number.before, limit: Math.min(number.limit ?? DEFAULT_LIMIT, MAX_LIMIT) } };
}

/** The account a search names: "#12" or "12" is an ID, anything else a login or nickname. Null when nobody matches. */
function findPlayer(db, text) {
  const id = Number(/^#?(\d{1,15})$/.exec(text)?.[1] ?? 0);
  return (id && db.prepare('SELECT id, nick, login FROM users WHERE id = ?').get(id))
    || db.prepare('SELECT id, nick, login FROM users WHERE login = ? COLLATE NOCASE OR nick = ? COLLATE NOCASE ORDER BY id LIMIT 1').get(text, text)
    || null;
}

const escapeLike = (value) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/** One hand as the list shows it: who played and who won, without anyone's cards. */
function summary(row) {
  const players = parseJson(row.players, []);
  return {
    id: row.id, hand_id: row.hand_id, hand_no: row.hand_no, table_id: row.table_id, table_name: row.table_name,
    tournament_id: row.tournament_id, game: row.game, board: row.board, pot: row.pot, created_at: row.created_at,
    players: (Array.isArray(players) ? players : []).map((p) => ({ id: p?.id ?? null, nick: p?.nick ?? null, isBot: Boolean(p?.isBot), win: Number(p?.win) || 0 })),
  };
}

/** Whether an index leads straight to the hands. Any other filter may have to read every hand. */
const isDirect = ({ player, tournament, table, game, minPot, from, to }) => Boolean(player || tournament || !(table || game || minPot || from || to));

export function searchHands(db, filters) {
  const player = filters.player ? findPlayer(db, filters.player) : null;
  if (filters.player && !player) return { hands: [], hasMore: false, player: null };
  const where = [], values = [];
  const add = (sql, ...bound) => { where.push(sql); values.push(...bound); };
  if (player) add('p.user_id = ?', player.id);
  if (filters.before) add(player ? 'p.hand_row < ?' : 'h.id < ?', filters.before);
  if (filters.table) add("(h.table_id = ? OR h.table_name LIKE ? ESCAPE '\\')", filters.table, `%${escapeLike(filters.table)}%`);
  if (filters.tournament) add('h.tournament_id = ?', filters.tournament);
  if (filters.game) add('h.game = ?', filters.game);
  if (filters.minPot) add('h.pot >= ?', filters.minPot);
  if (filters.from) add('h.created_at >= ?', filters.from);
  if (filters.to) add('h.created_at < ?', nextDay(filters.to));
  const rows = db.prepare(`SELECT h.id,h.hand_id,h.hand_no,h.table_id,h.table_name,h.tournament_id,h.game,h.board,h.pot,h.players,h.created_at
    FROM ${player ? 'hand_players p JOIN hands h ON h.id = p.hand_row' : 'hands h'}
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${player ? 'p.hand_row' : 'h.id'} DESC LIMIT ?`).all(...values, filters.limit + 1);
  return { hands: rows.slice(0, filters.limit).map(summary), hasMore: rows.length > filters.limit, player };
}

const RECENT = 'h.hand_id, h.hand_no, h.table_id, h.table_name, h.game, h.board, h.pot, h.result, h.created_at';

function indexIsComplete(db) {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='hand_players_progress'").get();
  return Boolean(exists) && db.prepare('SELECT next_row FROM hand_players_progress WHERE id = 1').get()?.next_row === 0;
}

/** One person's newest hands. Until every older hand is indexed, the hands themselves are read. */
export function recentHandsOf(db, userId, limit) {
  if (indexIsComplete(db)) {
    return db.prepare(`SELECT ${RECENT} FROM hand_players p JOIN hands h ON h.id = p.hand_row WHERE p.user_id = ? ORDER BY p.hand_row DESC LIMIT ?`).all(userId, limit);
  }
  return db.prepare(`SELECT ${RECENT} FROM hands h WHERE h.players LIKE ? AND EXISTS (SELECT 1 FROM ${seatsOf('h')} WHERE CASE WHEN j.type='object' THEN json_extract(j.value,'$.id') = ? ELSE 0 END)
    ORDER BY h.id DESC LIMIT ?`).all(`%"id":${userId}%`, userId, limit);
}

/** A whole stored hand with its JSON columns read. */
export const storedHand = (row) => ({
  ...row, players: parseJson(row.players, []), result: parseJson(row.result, {}), actions: parseJson(row.actions, []), meta: parseJson(row.meta, {}),
});

export function createAdminHandsRoute({ db, json, requireAdmin }) {
  return async function handle(req, res, url) {
    if (url.pathname !== ROUTE) return false;
    if (!requireAdmin(req, res)) return true;
    if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return true; }
    const { filters, error } = parseHandsQuery(url.searchParams);
    if (error) { json(res, 400, { error }); return true; }
    const found = isDirect(filters) ? searchHands(db, filters) : await searchAside(db, filters, searchHands);
    if (!requireAdmin(req, res)) return true;
    const waiting = db.prepare('SELECT next_row FROM hand_players_progress WHERE id = 1').get().next_row;
    json(res, 200, { ...found, olderHandsWaiting: waiting });
    return true;
  };
}
