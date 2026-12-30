// SPDX-License-Identifier: AGPL-3.0-only
// Where every Diamond is: in an organizer's own stock, or with a player of that organizer.
// Each change is one immutable row, so the balances can always be worked out again from the ledger.
const MAX = 9_000_000_000;
const KINDS = "('stock_purchase','sale','buyback')";
const fail = (message, status = 409) => { throw Object.assign(new Error(message), { status }); };

/** Held against recorded, for each organizer's stock and each player. Diamonds issued before stock existed count for the player. */
export const DIAMOND_BOOK_SQL = `SELECT organizer_id AS owner, account, SUM(held) AS held, SUM(recorded) AS recorded FROM (
  SELECT organizer_id, 'stock' AS account, balance AS held, 0 AS recorded FROM organizer_diamond_stock
  UNION ALL SELECT organizer_id, CAST(user_id AS TEXT), balance, 0 FROM organizer_diamond_balances
  UNION ALL SELECT organizer_id, CAST(user_id AS TEXT), 0, quantity FROM organizer_diamond_issuances
  UNION ALL SELECT organizer_id, 'stock', 0, CASE kind WHEN 'sale' THEN -quantity ELSE quantity END FROM organizer_diamond_movements
  UNION ALL SELECT organizer_id, CAST(user_id AS TEXT), 0, CASE kind WHEN 'sale' THEN quantity ELSE -quantity END FROM organizer_diamond_movements WHERE kind<>'stock_purchase'
) GROUP BY organizer_id, account`;

export function createDiamondLedger({ db, now }) {
  const guard = (table, when, message) => ['INSERT', 'UPDATE'].map(event => `CREATE TRIGGER IF NOT EXISTS ${table}_${event.toLowerCase()}_guard BEFORE ${event} ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT,'${message}'); END;`).join('\n');
  const immutable = (table, message) => ['UPDATE', 'DELETE'].map(event => `CREATE TRIGGER IF NOT EXISTS ${table}_no_${event.toLowerCase()} BEFORE ${event} ON ${table} BEGIN SELECT RAISE(ABORT,'${message}'); END;`).join('\n');
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_diamond_balances(organizer_id INTEGER NOT NULL,user_id INTEGER NOT NULL,balance INTEGER NOT NULL CHECK(balance BETWEEN 0 AND ${MAX}),PRIMARY KEY(organizer_id,user_id));
    CREATE TABLE IF NOT EXISTS organizer_diamond_issuances(request_id TEXT PRIMARY KEY,organizer_id INTEGER NOT NULL,user_id INTEGER NOT NULL,quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 10000),created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS organizer_diamond_stock(organizer_id INTEGER PRIMARY KEY,balance INTEGER NOT NULL CHECK(balance BETWEEN 0 AND ${MAX}));
    CREATE TABLE IF NOT EXISTS organizer_diamond_movements(id INTEGER PRIMARY KEY AUTOINCREMENT,organizer_id INTEGER NOT NULL,user_id INTEGER NOT NULL,kind TEXT NOT NULL CHECK(kind IN ${KINDS}),quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 10000),cash_chips INTEGER NOT NULL CHECK(cash_chips BETWEEN 1 AND ${MAX}),reference TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(organizer_id,kind,reference));
    ${guard('organizer_diamond_balances', `NEW.balance NOT BETWEEN 0 AND ${MAX}`, 'invalid diamond balance')}
    ${immutable('organizer_diamond_issuances', 'diamond issuance journal is immutable')}
    ${immutable('organizer_diamond_movements', 'diamond ledger is immutable')}
  `);

  const stock = organizerId => db.prepare('SELECT balance FROM organizer_diamond_stock WHERE organizer_id=?').get(organizerId)?.balance || 0;
  const held = (organizerId, userId) => db.prepare('SELECT balance FROM organizer_diamond_balances WHERE organizer_id=? AND user_id=?').get(organizerId, userId)?.balance || 0;
  const purchase = (organizerId, key) => db.prepare("SELECT quantity,cash_chips cashChips FROM organizer_diamond_movements WHERE organizer_id=? AND kind='stock_purchase' AND reference=?").get(organizerId, key);

  const changeStock = (organizerId, change) => {
    const next = stock(organizerId) + change;
    if (next < 0) fail('There are not enough Diamonds in stock. Buy more first.');
    if (next > MAX) fail('Diamond stock limit exceeded.');
    db.prepare('INSERT INTO organizer_diamond_stock VALUES(?,?) ON CONFLICT(organizer_id) DO UPDATE SET balance=excluded.balance').run(organizerId, next);
  };
  const changePlayer = (organizerId, userId, change) => {
    const next = held(organizerId, userId) + change;
    if (next < 0) fail('The player does not hold enough Diamonds of this club.');
    if (next > MAX) fail('Diamond balance limit exceeded.');
    db.prepare('INSERT INTO organizer_diamond_balances VALUES(?,?,?) ON CONFLICT(organizer_id,user_id) DO UPDATE SET balance=excluded.balance').run(organizerId, userId, next);
  };

  /** One movement, inside the transaction that also moves its Cash Chips. */
  function moveInTransaction({ organizerId, userId, kind, quantity, cashChips, reference }) {
    if (!db.isTransaction) throw new Error('A Diamond movement needs the transaction of its Cash Chips.');
    if (kind === 'sale') { changeStock(organizerId, -quantity); changePlayer(organizerId, userId, quantity); }
    else if (kind === 'buyback') { changePlayer(organizerId, userId, -quantity); changeStock(organizerId, quantity); }
    else changeStock(organizerId, quantity);
    db.prepare('INSERT INTO organizer_diamond_movements(organizer_id,user_id,kind,quantity,cash_chips,reference,created_at) VALUES(?,?,?,?,?,?,?)').run(organizerId, userId, kind, quantity, cashChips, reference, now());
  }

  /** Every account whose balance differs from the ledger. Empty means bought + issued earlier = stock + players. */
  const reconcile = () => db.prepare(DIAMOND_BOOK_SQL).all().filter(row => row.held !== row.recorded)
    .map(row => ({ organizerId: row.owner, account: row.account, held: row.held, recorded: row.recorded }));
  /** The latest movements of a club, newest first. */
  const history = organizerId => db.prepare(`SELECT m.id,m.kind,m.quantity,m.cash_chips cashChips,u.nick userName,m.created_at createdAt FROM organizer_diamond_movements m JOIN users u ON u.id=m.user_id WHERE m.organizer_id=? ORDER BY m.id DESC LIMIT 100`).all(organizerId);
  const sum = (sql, organizerId) => db.prepare(sql).get(organizerId).total;
  const supply = organizerId => ({
    bought: sum("SELECT COALESCE(SUM(quantity),0) total FROM organizer_diamond_movements WHERE organizer_id=? AND kind='stock_purchase'", organizerId),
    issuedEarlier: sum('SELECT COALESCE(SUM(quantity),0) total FROM organizer_diamond_issuances WHERE organizer_id=?', organizerId),
    stock: stock(organizerId),
    players: sum('SELECT COALESCE(SUM(balance),0) total FROM organizer_diamond_balances WHERE organizer_id=?', organizerId),
  });
  return { stock, held, purchase, moveInTransaction, history, reconcile, supply };
}
