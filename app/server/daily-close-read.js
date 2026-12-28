// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Reads the books for one daily close: what every wallet held, what was recorded, and what it holds now.
 *
 * Everything is read inside one transaction, so a hand that ends meanwhile is either wholly in or wholly
 * out. It only reads, and runs on its own thread (database-files.js): no table waits for it.
 */

/** Smallest units per recorded amount. Play Money is recorded in whole chips and in hundredths, in one wallet. */
const UNIT = Object.freeze({ USD: { wallet: 'balance', scale: 1 }, PLAY: { wallet: 'balance', scale: 100 }, TICKET: { wallet: 'tickets', scale: 1 }, GEM: { wallet: 'gems', scale: 1 } });
export const WALLETS = Object.freeze(['balance', 'tickets', 'gems']);
/** What a new account is created with, before anything is recorded for it. */
export const STARTING_TICKETS = 5;
export const MAX_GAPS = 200;

const byWallet = (make) => Object.fromEntries(WALLETS.map((wallet) => [wallet, make(wallet)]));
const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

/** Accounts whose own ledger does not add up to their balance: money an organizer bought or owes. */
const BOOKS = Object.freeze([
  { book: 'credits', table: 'organizer_billing_accounts', sql: `SELECT user_id AS owner, '' AS account, SUM(held) AS held, SUM(recorded) AS recorded FROM (
      SELECT user_id, balance_cents AS held, 0 AS recorded FROM organizer_billing_accounts
      UNION ALL SELECT user_id, 0, amount_cents FROM organizer_billing_ledger) GROUP BY user_id` },
  { book: 'cash_chips', table: 'organizer_chip_accounts', sql: `SELECT organizer_id AS owner, account, SUM(held) AS held, SUM(recorded) AS recorded FROM (
      SELECT organizer_id, account_key AS account, balance AS held, 0 AS recorded FROM organizer_chip_accounts
      UNION ALL SELECT organizer_id, to_account, 0, amount FROM organizer_chip_journals WHERE to_account IS NOT NULL
      UNION ALL SELECT organizer_id, from_account, 0, -amount FROM organizer_chip_journals WHERE from_account IS NOT NULL) GROUP BY organizer_id, account` },
  { book: 'diamonds', table: 'organizer_diamond_balances', sql: `SELECT organizer_id AS owner, CAST(user_id AS TEXT) AS account, SUM(held) AS held, SUM(recorded) AS recorded FROM (
      SELECT organizer_id, user_id, balance AS held, 0 AS recorded FROM organizer_diamond_balances
      UNION ALL SELECT organizer_id, user_id, 0, quantity FROM organizer_diamond_issuances) GROUP BY organizer_id, user_id` },
]);

function readBooks(db) {
  return BOOKS.filter(({ table }) => hasTable(db, table)).map(({ book, sql }) => {
    const accounts = db.prepare(sql).all();
    return { book, accounts: accounts.length, held: accounts.reduce((sum, row) => sum + row.held, 0),
      gaps: accounts.filter((row) => row.held !== row.recorded) };
  });
}

/** Everything recorded after `fromTx`: per person and wallet, and per kind. */
function readMovements(db, fromTx, toTx) {
  const people = new Map(), kinds = new Map();
  const rows = db.prepare(`SELECT user_id, kind, currency, COUNT(*) AS n, SUM(MAX(amount, 0)) AS received, SUM(MIN(amount, 0)) AS paid
    FROM transactions WHERE id > ? AND id <= ? GROUP BY user_id, kind, currency`);
  for (const row of rows.iterate(fromTx, toTx)) {
    const unit = UNIT[row.currency];
    if (!unit) continue; // Not a wallet of a player account.
    const received = Math.round(row.received * unit.scale), paid = Math.round(row.paid * unit.scale);
    const own = people.get(row.user_id) ?? byWallet(() => 0);
    people.set(row.user_id, { ...own, [unit.wallet]: own[unit.wallet] + received + paid });
    const key = `${unit.wallet}\n${row.kind}`;
    const kind = kinds.get(key) ?? { wallet: unit.wallet, kind: row.kind, count: 0, received: 0, paid: 0 };
    kinds.set(key, { ...kind, count: kind.count + row.n, received: kind.received + received, paid: kind.paid + paid });
  }
  return { people, kinds: [...kinds.values()] };
}

function compare(db, people, isFirst) {
  const totals = byWallet(() => ({ opening: 0, moved: 0, starting: 0, gap: 0, closing: 0 }));
  const gaps = [], changed = [];
  const rows = db.prepare(`SELECT u.id, u.nick, u.balance, u.tickets, u.gems, w.user_id AS known,
    w.balance AS was_balance, w.tickets AS was_tickets, w.gems AS was_gems FROM users u LEFT JOIN close_wallets w ON w.user_id = u.id`);
  for (const row of rows.iterate()) {
    const moved = people.get(row.id);
    if (row.known === null || WALLETS.some((wallet) => row[wallet] !== row[`was_${wallet}`])) changed.push([row.id, row.balance, row.tickets, row.gems]);
    for (const wallet of WALLETS) {
      const total = totals[wallet];
      total.closing += row[wallet];
      if (isFirst) continue;
      const opening = row[`was_${wallet}`] ?? 0, movement = moved?.[wallet] ?? 0;
      const rest = row[wallet] - opening - movement;
      const starting = row.known === null && wallet === 'tickets' && rest === STARTING_TICKETS ? rest : 0;
      total.opening += opening; total.moved += movement; total.starting += starting;
      if (rest === starting) continue;
      total.gap += rest;
      gaps.push({ userId: row.id, nick: row.nick, wallet, expected: opening + movement, actual: row[wallet], gap: rest });
    }
  }
  gaps.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
  return { totals, gaps: gaps.slice(0, MAX_GAPS), gapCount: gaps.length, changed };
}

/**
 * What changed since the previous close; the first one only notes what is there. The previous close is read here too:
 * its last movement and the wallets it noted belong together, and another close may be saved at any moment.
 */
export function readClose(db) {
  db.exec('BEGIN');
  try {
    const previous = db.prepare('SELECT * FROM daily_closes ORDER BY id DESC LIMIT 1').get() ?? null;
    const isFirst = !previous;
    const toTx = Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM transactions').get().id);
    const { people, kinds } = isFirst ? { people: new Map(), kinds: [] } : readMovements(db, previous.to_tx, toTx);
    return { previous, toTx, kinds, ...compare(db, people, isFirst), books: readBooks(db) };
  } finally { db.exec('ROLLBACK'); }
}
