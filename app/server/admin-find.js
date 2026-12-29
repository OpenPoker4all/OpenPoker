// SPDX-License-Identifier: AGPL-3.0-only
/**
 * GET /api/admin/find?q=   one search for everything with an ID or a name.
 *
 * Exact IDs come first, then names. Each result says what it is (`kind`), which page opens it (`open`)
 * and, for a record without a page of its own, its facts and the people in it.
 */
import { catchUpAuditTargets } from './audit-targets.js';

const ROUTE = '/api/admin/find';
const MIN_TEXT = 2;
const MAX_TEXT = 200;
const PER_KIND = 8;

const escapeLike = (value) => value.replace(/[\\%_]/g, (c) => `\\${c}`);
/** The first text that sorts after everything starting with `value`. */
const afterPrefix = (value) => `${value}\u{10FFFF}`;
const HAND_PREFIX_MIN = 6;

/** `search(q)` returns results, exact matches first. */
export function createFinder(db, { settingKeys }) {
  const exists = (table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(table));
  const list = (table, sql) => { const query = exists(table) ? db.prepare(sql) : null; return (...values) => (query ? query.all(...values) : []); };
  const LIKE = "LIKE ? ESCAPE '\\'";

  const users = list('users', `SELECT id, nick, login, banned, deleted_at, (id = ?1) AS by_id, (login = ?2 COLLATE NOCASE OR nick = ?2 COLLATE NOCASE OR email = ?2 COLLATE NOCASE) AS same,
      (nick LIKE ?3 ESCAPE '\\' OR login LIKE ?3 ESCAPE '\\') AS named FROM users
    WHERE id = ?1 OR login LIKE ?3 ESCAPE '\\' OR nick LIKE ?3 ESCAPE '\\' OR email LIKE ?3 ESCAPE '\\' ORDER BY by_id DESC, same DESC, id LIMIT ${PER_KIND}`);
  const hands = list('hands', `SELECT hand_id, table_name, game, created_at FROM hands WHERE hand_id >= ? AND hand_id < ? ORDER BY hand_id DESC LIMIT ${PER_KIND}`);
  const named = (table, columns) => list(table, `SELECT ${columns}, (CAST(id AS TEXT) = ?1) AS same FROM ${table} WHERE CAST(id AS TEXT) = ?1 OR id LIKE ?2 ESCAPE '\\' OR ${table === 'tables' || table === 'tournaments' ? 'name' : 'title'} LIKE ?2 ESCAPE '\\' ORDER BY same DESC, ${table === 'tournaments' ? 'start_at DESC' : 'id'} LIMIT ${PER_KIND}`);
  const tables = named('tables', 'id, name, game, enabled'), tournaments = named('tournaments', 'id, name, status, start_at');
  const missions = named('missions', 'id, title, active'), banners = named('banners', 'id, title, slot, enabled'), campaigns = named('campaigns', 'id, title, status');
  /** Tables and events that were deleted are still known from their hands. */
  const oldRooms = list('hands', `SELECT table_id AS id, table_name AS name, tournament_id, MAX(id) AS last FROM hands WHERE table_id = ? HAVING last IS NOT NULL`);
  const oldEvents = list('hands', `SELECT tournament_id AS id, table_name AS name, MAX(id) AS last FROM hands WHERE tournament_id = ? HAVING last IS NOT NULL`);
  /** Anything else that was deleted is still known from its history. */
  const recorded = list('audit_targets', "SELECT DISTINCT kind FROM audit_targets WHERE target = ? AND kind IN ('table','tournament','mission','banner','campaign')");
  const transactions = list('transactions', 'SELECT x.*, u.nick FROM transactions x LEFT JOIN users u ON u.id = x.user_id WHERE x.id = ?');
  const reports = list('reports', 'SELECT r.*, a.nick AS reporter, b.nick AS target FROM reports r LEFT JOIN users a ON a.id = r.reporter_id LEFT JOIN users b ON b.id = r.target_id WHERE r.id = ?');
  const support = list('support_requests', 'SELECT s.*, u.nick FROM support_requests s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?');
  const audit = list('audit_log', 'SELECT id, actor, action, detail, created_at FROM audit_log WHERE id = ?');
  const orders = list('marketplace_orders', 'SELECT o.*, u.nick FROM marketplace_orders o LEFT JOIN users u ON u.id = o.buyer_user_id WHERE o.id = ?');
  const clubOrders = list('club_entry_orders', `SELECT o.*, u.nick, g.nick AS organizer, p.transaction_id, p.outcome FROM club_entry_orders o LEFT JOIN users u ON u.id = o.user_id LEFT JOIN users g ON g.id = o.organizer_id
    LEFT JOIN club_entry_payments p ON p.order_id = o.id WHERE o.id = ?1 OR o.reference = ?1 OR p.transaction_id = ?1 LIMIT ${PER_KIND}`);
  const clubs = list('organizer_club_profiles', `SELECT c.owner_id, c.name, u.nick FROM organizer_club_profiles c LEFT JOIN users u ON u.id = c.owner_id WHERE c.name ${LIKE} ORDER BY c.name LIMIT ${PER_KIND}`);
  const slugs = list('organizer_club_slugs', `SELECT s.owner_id, s.slug, u.nick FROM organizer_club_slugs s LEFT JOIN users u ON u.id = s.owner_id WHERE s.slug ${LIKE} ORDER BY s.slug LIMIT ${PER_KIND}`);

  const person = (id, nick, role) => ({ id, nick: nick ?? `#${id}`, role });
  const record = (kind, id, title, at, facts, people = [], hand = null) => ({ kind, id: String(id), title, at, facts, people: people.filter((p) => p.id), hand, isExact: true });

  function byNumber(number) {
    return [
      ...transactions(number).map((x) => record('transaction', x.id, x.memo || x.kind, x.created_at,
        { kind: x.kind, currency: x.currency, amount: x.amount, balance_after: x.balance_after, reference: x.reference, tournament_id: x.tournament_id }, [person(x.user_id, x.nick, 'player')])),
      ...reports(number).map((r) => record('report', r.id, r.reason, r.created_at, { status: r.status, detail: r.detail }, [person(r.reporter_id, r.reporter, 'reporter'), person(r.target_id, r.target, 'reported')], r.hand_id)),
      ...support(number).map((s) => record('support', s.id, s.subject, s.created_at, { status: s.status, closed_by: s.closed_by }, [person(s.user_id, s.nick, 'player')])),
      ...audit(number).map((a) => record('change', a.id, a.action, a.created_at, { actor: a.actor, detail: a.detail })),
    ];
  }

  return function find(text) {
    const q = text.replace(/^#/, '').trim();
    const number = /^\d{1,15}$/.test(q) ? Number(q) : 0;
    const like = `%${escapeLike(q)}%`;
    const live = [...tables(q, like).map((t) => ({ kind: 'table', id: t.id, title: t.name, note: t.game, isExact: Boolean(t.same) })),
      ...tournaments(q, like).map((t) => ({ kind: 'tournament', id: t.id, title: t.name, note: t.status, at: t.start_at, isExact: Boolean(t.same) }))];
    const isLive = (kind) => live.some((item) => item.kind === kind && item.isExact);
    const found = [
      ...hands(q, q.length >= HAND_PREFIX_MIN ? afterPrefix(q) : `${q}\u0000`).map((h) => ({ kind: 'hand', id: h.hand_id, title: h.table_name || h.hand_id, note: h.game, at: h.created_at, isExact: h.hand_id === q })),
      ...users(number, q, like).map((u) => ({ kind: 'player', id: String(u.id), title: u.nick, note: `@${u.login}`, isExact: Boolean(u.by_id || u.same),
        ...(u.deleted_at ? { flag: 'deleted' } : u.banned ? { flag: 'banned' } : {}), ...(!u.by_id && !u.named ? { by: 'email' } : {}) })),
      ...live,
      ...(isLive('table') ? [] : oldRooms(q).map((t) => ({ kind: t.tournament_id ? 'tournament' : 'table', id: t.tournament_id ?? t.id, title: t.name || t.id, flag: t.tournament_id ? undefined : 'deleted', isExact: true }))),
      ...(isLive('tournament') ? [] : oldEvents(q).map((t) => ({ kind: 'tournament', id: t.id, title: t.name || t.id, flag: 'deleted', isExact: true }))),
      ...orders(q).map((o) => record('order', o.id, o.product_id, o.created_at, { status: o.status, price_cents: o.price_cents, currency: o.currency, publisher_id: o.publisher_id }, [person(o.buyer_user_id, o.nick, 'buyer')])),
      ...clubOrders(q).map((o) => record('club_order', o.id, o.reference, o.created_at, { status: o.status, fee_cents: o.fee_cents, transaction_id: o.transaction_id, outcome: o.outcome },
        [person(o.user_id, o.nick, 'player'), person(o.organizer_id, o.organizer, 'organizer')])),
      ...clubs(like).map((c) => ({ kind: 'club', id: String(c.owner_id), title: c.name, note: c.nick, isExact: false })),
      ...slugs(like).map((c) => ({ kind: 'club', id: String(c.owner_id), title: c.slug, note: c.nick, isExact: c.slug === q })),
      ...(number ? byNumber(number) : []),
      ...missions(q, like).map((m) => ({ kind: 'mission', id: String(m.id), title: m.title, isExact: false })),
      ...banners(q, like).map((b) => ({ kind: 'banner', id: String(b.id), title: b.title || b.slot, note: b.slot, isExact: false })),
      ...campaigns(q, like).map((c) => ({ kind: 'campaign', id: String(c.id), title: c.title, note: c.status, isExact: Boolean(c.same) })),
      ...settingKeys().filter((key) => key.includes(q.toLowerCase().replace(/\s+/g, '_'))).slice(0, PER_KIND).map((key) => ({ kind: 'settings', id: key, title: key, isExact: false })),
    ];
    const isListed = (kind) => found.some((item) => item.kind === kind && item.id === q);
    const deleted = recorded(q).filter(({ kind }) => !isListed(kind)).map(({ kind }) => ({ kind, id: q, title: q, flag: 'deleted', isExact: true }));
    const unique = [...new Map([...found, ...deleted].map((item) => [`${item.kind}\n${item.id}`, item])).values()];
    return [...unique.filter((item) => item.isExact), ...unique.filter((item) => !item.isExact)];
  };
}

export function createAdminFindRoute({ db, json, requireAdmin, settingKeys }) {
  let find = null;
  return function handle(req, res, url) {
    if (url.pathname !== ROUTE) return false;
    if (!requireAdmin(req, res)) return true;
    if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return true; }
    const q = (url.searchParams.get('q') ?? '').trim();
    const isNumber = /^#?\d+$/.test(q);
    if (q.length > MAX_TEXT || (q.length < MIN_TEXT && !isNumber)) { json(res, 400, { error: `Type ${MIN_TEXT} to ${MAX_TEXT} characters, or an ID` }); return true; }
    find ??= createFinder(db, { settingKeys }); // On first use, when every feature has made its tables.
    catchUpAuditTargets(db);
    json(res, 200, { results: find(q) });
    return true;
  };
}
