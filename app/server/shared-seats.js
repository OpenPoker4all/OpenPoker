// SPDX-License-Identifier: AGPL-3.0-only
// Notes accounts that sit at one table from the same internet connection, so an administrator can look for one
// person playing several seats. It only notes: families, clubs and mobile networks share connections too.
// Addresses stay in memory with the open connection; the database keeps the accounts and times.

export const SHARED_SEATS_CHECK_MS = 60_000;
const ROUTE = '/api/admin/shared-seats';
const PAGE_LIMIT = 200;

/** Accounts (two or more per group) seated together that share an open connection's network. */
export function sharedSeats(tables, clients) {
  const connections = new Map(); // user id -> network -> browser labels
  for (const { userId, network, browser } of clients) {
    if (!userId || !network) continue;
    const networks = connections.get(userId) ?? new Map();
    connections.set(userId, networks.set(network, (networks.get(network) ?? new Set()).add(browser)));
  }
  return tables.flatMap(({ id, cashChips, players }) => players.flatMap((a, i) => players.slice(i + 1).flatMap((b) => {
    const [first, second] = [connections.get(a), connections.get(b)];
    const shared = first && second && a !== b ? [...first.keys()].filter((network) => second.has(network)) : [];
    if (!shared.length) return [];
    const sameBrowser = shared.some((network) => [...first.get(network)].some((label) => label && second.get(network).has(label)));
    return [{ tableId: id, cashChips, userA: Math.min(a, b), userB: Math.max(a, b), sameBrowser }];
  })));
}

export function createSharedSeats({ db, json, requireAdmin, readBody }) {
  db.exec(`CREATE TABLE IF NOT EXISTS shared_seats (
    id INTEGER PRIMARY KEY, user_a INTEGER NOT NULL, user_b INTEGER NOT NULL, minutes INTEGER NOT NULL DEFAULT 0,
    same_browser INTEGER NOT NULL DEFAULT 0, cash_chips INTEGER NOT NULL DEFAULT 0, last_table TEXT NOT NULL,
    first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, reviewed_at TEXT, UNIQUE(user_a,user_b))`);
  const save = db.prepare(`INSERT INTO shared_seats(user_a,user_b,minutes,same_browser,cash_chips,last_table,first_seen,last_seen)
    VALUES (?,?,1,?,?,?,?,?) ON CONFLICT(user_a,user_b) DO UPDATE SET minutes=minutes+1,
    same_browser=MAX(same_browser,excluded.same_browser), cash_chips=MAX(cash_chips,excluded.cash_chips),
    last_table=excluded.last_table, last_seen=excluded.last_seen`);

  /** One check, a minute apart: a pair at several tables counts once. */
  function check(tables, clients, now = new Date()) {
    const stamp = now.toISOString();
    const pairs = new Map();
    for (const seat of sharedSeats(tables, clients)) {
      const key = `${seat.userA}:${seat.userB}`, known = pairs.get(key);
      pairs.set(key, { ...seat, sameBrowser: seat.sameBrowser || !!known?.sameBrowser, cashChips: seat.cashChips || !!known?.cashChips });
    }
    for (const { userA, userB, sameBrowser, cashChips, tableId } of pairs.values()) save.run(userA, userB, Number(sameBrowser), Number(cashChips), tableId, stamp, stamp);
    return pairs.size;
  }

  /** Not for support staff: it is not on their route list (admin-staff.js). */
  async function handle(req, res, url) {
    if (url.pathname !== ROUTE && !url.pathname.startsWith(`${ROUTE}/`)) return false;
    if (!requireAdmin(req, res)) return true;
    if (url.pathname === ROUTE && req.method === 'GET') {
      json(res, 200, { pairs: db.prepare(`SELECT s.*, a.nick AS nick_a, b.nick AS nick_b FROM shared_seats s
        JOIN users a ON a.id=s.user_a JOIN users b ON b.id=s.user_b WHERE s.reviewed_at IS NULL OR s.last_seen>s.reviewed_at
        ORDER BY s.cash_chips DESC, s.last_seen DESC, s.id DESC LIMIT ?`).all(PAGE_LIMIT) });
      return true;
    }
    if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return true; }
    await readBody(req);
    const actor = requireAdmin(req, res); if (!actor) return true; // The role may have been taken away meanwhile.
    const id = Number(url.pathname.slice(ROUTE.length + 1));
    const changed = Number.isSafeInteger(id) && db.prepare('UPDATE shared_seats SET reviewed_at=? WHERE id=?').run(new Date().toISOString(), id).changes;
    if (!changed) { json(res, 404, { error: 'Not found' }); return true; }
    db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(actor.login, 'shared_seats_reviewed', `pair ${id}`);
    json(res, 200, { ok: true });
    return true;
  }
  return { check, handle };
}
