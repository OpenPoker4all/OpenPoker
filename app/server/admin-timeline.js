// SPDX-License-Identifier: AGPL-3.0-only
/**
 * GET /api/admin/timeline?kind=player|table|tournament|campaign&id=&only=&before=
 *
 * Everything recorded about one player, table or event as one list, newest first. Each source keeps its
 * own place in `before` ("money:812,hands:4410"), so no page repeats or skips a row. Hands are listed
 * without cards: opening one shows them, and is recorded.
 */
import { catchUpAuditTargets, targetsOf } from './audit-targets.js';
import { HAND_WHOLE_CHIPS, hasWholeChips } from './chip-units.js';

const ROUTE = '/api/admin/timeline';
const PAGE_ROWS = 50;
const START = Number.MAX_SAFE_INTEGER;

/** Stored times are UTC without saying so, some with milliseconds. */
export const isoTime = (text) => {
  const value = String(text ?? '');
  const time = Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/.test(value) ? `${value.replace(' ', 'T')}Z` : value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};
const parsedList = (text) => { try { const value = JSON.parse(text); return Array.isArray(value) ? value : []; } catch { return []; } };

const HAND = `h.id, h.hand_id, h.table_id, h.table_name, h.tournament_id, h.game, h.pot, h.players, h.created_at AS at, ${HAND_WHOLE_CHIPS} AS whole_chips`;
const MONEY = `SELECT x.id, x.created_at AS at, x.user_id, u.nick, x.kind, x.currency, x.amount, x.balance_after, x.memo, x.tournament_id
  FROM transactions x LEFT JOIN users u ON u.id = x.user_id`;
const AUDIT = 'a.id, a.created_at AS at, a.actor, a.action, a.detail';
const ABOUT = `SELECT ${AUDIT} FROM audit_targets t JOIN audit_log a ON a.id = t.audit_id`;

/** What one hand meant for `playerId`, or only who won it. Cards are left out. */
function handEvent({ players, ...hand }, playerId = null) {
  const seats = parsedList(players);
  const own = playerId === null ? null : seats.find((seat) => seat?.id === playerId && !seat.isBot);
  return { ...hand, winners: seats.filter((seat) => Number(seat?.win) > 0).map((seat) => String(seat.nick ?? '')),
    ...(own ? { paid_in: Number(own.totalBet) || 0, won: Number(own.win) || 0 } : {}) };
}

/** Per kind: `{ source: (id, before, limit) => rows }`, each newest first by its own `id`. */
function createSources(db) {
  const list = (sql) => { const query = db.prepare(sql); return (...values) => query.all(...values); };
  const playerHands = list(`SELECT ${HAND} FROM hand_players p JOIN hands h ON h.id = p.hand_row WHERE p.user_id = ? AND p.hand_row < ? ORDER BY p.hand_row DESC LIMIT ?`);
  const hands = (column) => { const rows = list(`SELECT ${HAND} FROM hands h WHERE h.${column} = ? AND h.id < ? ORDER BY h.id DESC LIMIT ?`); return (...values) => rows(...values).map((row) => handEvent(row)); };
  const entries = (where) => list(`SELECT r.rowid AS id, r.created_at AS at, r.user_id, u.nick, r.tournament_id, t.name AS tournament
    FROM tourney_regs r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN tournaments t ON t.id = r.tournament_id WHERE r.${where} = ? AND r.rowid < ? ORDER BY r.rowid DESC LIMIT ?`);
  const about = (kind) => { const rows = list(`${ABOUT} WHERE t.kind = '${kind}' AND t.target = ? AND t.audit_id < ? ORDER BY t.audit_id DESC LIMIT ?`); return (id, ...rest) => rows(String(id), ...rest).map(withUnit); };
  const account = db.prepare('SELECT login, created_at, deleted_at FROM users WHERE id = ?');
  /** The name this account acts under, and since when. A deleted account's name is free for someone else. */
  const actorOf = (id) => {
    const { login, created_at: from, deleted_at: until } = account.get(id);
    const name = login.startsWith(`deleted:${id}:`) ? login.slice(`deleted:${id}:`.length) : login;
    // The site itself writes as "system", and some rows name their actor by account number.
    const isOwn = name !== 'system' && (!/^\d+$/.test(name) || name === String(id));
    return [isOwn ? name : null, from ?? '', until ?? '9999'];
  };
  const hadName = db.prepare("SELECT 1 FROM users WHERE id <> ? AND login IN (?, 'deleted:' || id || ':' || ?)");
  /** The account number as rows name it, or null when it is a name that someone else has or had. */
  const numberOf = (id) => (hadName.get(id, String(id), String(id)) ? null : String(id));
  const rowOf = { table: db.prepare('SELECT * FROM tables WHERE id = ?'), tournament: db.prepare('SELECT * FROM tournaments WHERE id = ?') };
  /** Old and new prices are in the unit of the table or event they belong to. */
  const withUnit = (row) => {
    const { kind, target } = targetsOf(row).find((item) => Object.hasOwn(rowOf, item.kind)) ?? {};
    return kind && hasWholeChips(rowOf[kind].get(target)) ? { ...row, whole_chips: 1 } : row;
  };
  // A report is its own entry already, and opening this list is not worth one.
  const playerAudit = list(`SELECT * FROM (
      SELECT * FROM (${ABOUT} WHERE t.kind = 'player' AND t.target = ? AND t.audit_id < ? ORDER BY t.audit_id DESC LIMIT ?)
      UNION SELECT * FROM (SELECT ${AUDIT} FROM audit_log a WHERE a.actor = ? AND a.created_at >= ? AND a.created_at <= ? AND a.id < ? AND a.action <> 'report' ORDER BY a.id DESC LIMIT ?)
      UNION SELECT * FROM (SELECT ${AUDIT} FROM audit_log a WHERE a.actor = ? AND a.id < ? AND a.action <> 'report' ORDER BY a.id DESC LIMIT ?)
    ) ORDER BY id DESC LIMIT ?`);
  return {
    player: {
      money: list(`${MONEY} WHERE x.user_id = ? AND x.id < ? ORDER BY x.id DESC LIMIT ?`),
      hands: (id, ...rest) => playerHands(id, ...rest).map((row) => handEvent(row, id)),
      entries: entries('user_id'),
      reports: (() => {
        const rows = list(`SELECT r.id, r.created_at AS at, r.reporter_id, r.target_id, a.nick AS reporter, b.nick AS target, r.reason, r.detail, r.hand_id, r.status
          FROM reports r LEFT JOIN users a ON a.id = r.reporter_id LEFT JOIN users b ON b.id = r.target_id WHERE ? IN (r.reporter_id, r.target_id) AND r.id < ? ORDER BY r.id DESC LIMIT ?`);
        return (...values) => rows(...values);
      })(),
      support: list('SELECT s.id, s.created_at AS at, s.subject, s.status FROM support_requests s WHERE s.user_id = ? AND s.id < ? ORDER BY s.id DESC LIMIT ?'),
      sessions: list('SELECT s.rowid AS id, s.created_at AS at, s.device FROM sessions s WHERE s.user_id = ? AND s.rowid < ? ORDER BY s.rowid DESC LIMIT ?'), // Never the token.
      account: list('SELECT 1 AS id, created_at AS at, login FROM users WHERE id = ? AND 1 < ? LIMIT ?'),
      changes: (id, before, limit) => playerAudit(String(id), before, limit, ...actorOf(id), before, limit, numberOf(id), before, limit, limit).map(withUnit),
    },
    table: { hands: hands('table_id'), changes: about('table') },
    tournament: { money: list(`${MONEY} WHERE x.tournament_id = ? AND x.id < ? ORDER BY x.id DESC LIMIT ?`), hands: hands('tournament_id'), entries: entries('tournament_id'), changes: about('tournament') },
    campaign: { changes: about('campaign') },
  };
}

/** Where each source continues, or null when `text` is not one of ours. */
function cursorFrom(text, names) {
  if (!text) return {};
  const pairs = text.split(',').map((part) => /^([a-z]+):(\d{1,16})$/.exec(part));
  if (pairs.some((pair) => !pair || !names.includes(pair[1]))) return null;
  return Object.fromEntries(pairs.map(([, name, id]) => [name, Number(id)]));
}

/** The newest `limit` events over all sources, and where the next page starts (null at the end). */
export function mergeTimeline(sources, id, cursor, limit = PAGE_ROWS) {
  const queues = Object.entries(sources).map(([type, read]) => ({
    type, place: cursor[type] ?? START, rows: read(id, cursor[type] ?? START, limit + 1).map(({ at, ...row }) => ({ type, at: isoTime(at), ...row })),
  }));
  const events = [];
  while (events.length < limit) {
    const next = queues.filter(({ rows }) => rows.length).sort((a, b) => String(b.rows[0].at).localeCompare(String(a.rows[0].at)))[0];
    if (!next) break;
    const event = next.rows.shift();
    next.place = event.id;
    events.push(event);
  }
  const hasMore = queues.some(({ rows }) => rows.length);
  return { events, before: hasMore ? queues.filter(({ place }) => place !== START).map(({ type, place }) => `${type}:${place}`).join(',') : null };
}

const SUBJECT = Object.freeze({
  player: 'SELECT id, nick AS name FROM users WHERE id = ?',
  table: 'SELECT id, name FROM tables WHERE id = ?',
  tournament: 'SELECT id, name, status FROM tournaments WHERE id = ?',
  campaign: 'SELECT id, title AS name FROM campaigns WHERE id = ?',
});

export function createAdminTimelineRoute({ db, json, requireAdmin, readLog }) {
  // Entries are found by player here; the table itself is ordered by event.
  db.exec('CREATE INDEX IF NOT EXISTS idx_tourney_regs_user ON tourney_regs(user_id)');
  let sources = null;
  const waitingHands = db.prepare('SELECT next_row FROM hand_players_progress WHERE id = 1');

  return function handle(req, res, url) {
    if (url.pathname !== ROUTE) return false;
    const actor = requireAdmin(req, res);
    if (!actor) return true;
    if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return true; }
    sources ??= createSources(db); // On first use, when every feature has made its tables.
    const get = (name) => url.searchParams.get(name) ?? '';
    const kind = get('kind');
    const id = kind === 'player' ? Number(get('id')) : get('id');
    if (!Object.hasOwn(sources, kind) || !id || (kind === 'player' && !Number.isSafeInteger(id)) || get('id').length > 200) { json(res, 400, { error: 'Unknown kind or ID' }); return true; }
    const all = sources[kind], only = get('only');
    if (only && !Object.hasOwn(all, only)) { json(res, 400, { error: 'Unknown filter' }); return true; }
    const wanted = only ? { [only]: all[only] } : all;
    const cursor = cursorFrom(get('before'), Object.keys(wanted));
    if (!cursor) { json(res, 400, { error: 'Unknown page' }); return true; }
    const subject = db.prepare(SUBJECT[kind]).get(id) ?? null;
    if (kind === 'player' && !subject) { json(res, 404, { error: 'not found' }); return true; }
    const isIndexed = catchUpAuditTargets(db);
    const page = mergeTimeline(wanted, id, cursor);
    // A table or event that was deleted is still found through its hands and history.
    if (!subject && !page.events.length && !get('before')) { json(res, 404, { error: 'not found' }); return true; }
    if (kind === 'player') readLog.viewed(actor, 'view_player', `user ${id}`);
    json(res, 200, { kind, id, name: subject?.name ?? null, exists: Boolean(subject), sources: Object.keys(all), ...page, changesWaiting: !isIndexed,
      olderHandsWaiting: kind === 'player' ? waitingHands.get().next_row : 0 });
    return true;
  };
}
