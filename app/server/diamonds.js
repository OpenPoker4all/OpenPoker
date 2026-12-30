// SPDX-License-Identifier: AGPL-3.0-only
// The Diamond plug-in. Organizers buy Diamonds with their own Cash Chips, then sell them to their players and buy them back at
// prices they choose. Everything is paid in that club's Cash Chips; no money moves here.
import { randomUUID } from 'node:crypto';
import { createDiamondLedger } from './diamond-ledger.js';
import { createDiamondPlugin, DIAMOND_USE_NOTICE } from './diamond-plugin.js';
import { membershipSource } from './owner-waiver.js';

/** One Diamond is worth $1, which is 10,000 Cash Chips at the platform's supply price. */
export const DIAMOND_VALUE_CHIPS = 10_000;
export const ORGANIZER_DISCOUNT_PERCENT = 5;
/** What an organizer burns for each Diamond bought into stock. */
export const DIAMOND_STOCK_COST = DIAMOND_VALUE_CHIPS * (100 - ORGANIZER_DISCOUNT_PERCENT) / 100;

const MAX_TOTAL = 9_000_000_000, MAX_QUANTITY = 10_000;
const STATES = "('requested','approved','rejected','cancelled')";
const RESULT = { approve: 'approved', reject: 'rejected', cancel: 'cancelled' };
/** The two agreements between a player and an organizer. The price is saved with each one. */
const DEALS = {
  sale: { table: 'organizer_diamond_requests', name: 'Diamond request', chipKind: 'diamond_retail', chipReference: id => `diamond:${id}:retail`, short: 'The player does not have enough Cash Chips for this request.' },
  buyback: { table: 'organizer_diamond_buybacks', name: 'Diamond offer', chipKind: 'diamond_buyback', chipReference: id => `diamond:${id}:buyback`, short: 'You do not have enough Cash Chips to buy these Diamonds back.' },
};
const NON_GUEST = `(length(login)<>18 OR substr(login,1,6)<>'guest_' OR substr(login,15,1)<>'-' OR lower(substr(login,7,8) || substr(login,16,3)) NOT GLOB '${'[0-9a-f]'.repeat(11)}')`;
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const whole = (value, name, max = MAX_TOTAL) => { if (!Number.isSafeInteger(value) || value < 1 || value > max) fail(`${name} must be a whole number from 1 to ${max}.`); return value; };
const key = value => { if (typeof value !== 'string' || !/^[A-Za-z0-9:_-]{8,120}$/.test(value)) fail('Invalid idempotency key.'); return value; };

const dealTable = table => `
  CREATE TABLE IF NOT EXISTS ${table}(id TEXT PRIMARY KEY,organizer_id INTEGER NOT NULL,user_id INTEGER NOT NULL,quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND ${MAX_QUANTITY}),price_cash_chips INTEGER NOT NULL CHECK(price_cash_chips BETWEEN 1 AND ${MAX_TOTAL}),state TEXT NOT NULL CHECK(state IN ${STATES}),key TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(user_id,key));
  ${['INSERT', 'UPDATE'].map(event => `CREATE TRIGGER IF NOT EXISTS ${table}_${event.toLowerCase()}_guard BEFORE ${event} ON ${table} WHEN NEW.quantity NOT BETWEEN 1 AND ${MAX_QUANTITY} OR NEW.price_cash_chips NOT BETWEEN 1 AND ${MAX_TOTAL} OR NEW.state NOT IN ${STATES} BEGIN SELECT RAISE(ABORT,'invalid diamond request'); END;`).join('\n')}`;

export function createDiamonds({ db, chips, clubs, now = () => new Date().toISOString(), enabled = true, terms: statement, assertMovementAllowed }) {
  if (typeof assertMovementAllowed !== 'function') throw new TypeError('assertMovementAllowed is required.');
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_diamond_offers(organizer_id INTEGER PRIMARY KEY,price_cash_chips INTEGER NOT NULL CHECK(price_cash_chips BETWEEN 1 AND ${MAX_TOTAL}),updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS organizer_diamond_buyback_prices(organizer_id INTEGER PRIMARY KEY,price_cash_chips INTEGER NOT NULL CHECK(price_cash_chips BETWEEN 1 AND ${MAX_TOTAL}),updated_at TEXT NOT NULL);
    ${dealTable(DEALS.sale.table)}
    ${dealTable(DEALS.buyback.table)}
  `);
  const ledger = createDiamondLedger({ db, now }), plugin = createDiamondPlugin({ db, now, terms: statement });

  const requireEnabled = () => { if (!enabled) fail('Diamonds are switched off.', 409); };
  const active = id => db.prepare(`SELECT id,login,nick FROM users WHERE id=? AND COALESCE(banned,0)=0 AND deleted_at IS NULL AND ${NON_GUEST}`).get(id) || fail('Active permanent user required.', 403);
  const isOrganizer = id => Boolean(db.prepare(`SELECT 1 ok FROM ${membershipSource(db)} WHERE user_id=? AND role='organizer' AND active=1 AND julianday(expires_at)>julianday(?)`).get(id, now()));
  /** An organizer who may trade: membership, the plug-in in their club, and its current statement accepted. */
  const trader = id => { const user = owner(id); plugin.requireReady(id); return user; };
  const owner = id => { const user = active(id); if (!isOrganizer(id)) fail('Active organizer membership required.', 403); return user; };
  const transaction = work => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  };
  const moveChips = (movement, short) => {
    try { return chips.moveInTransaction(movement); }
    catch (error) { throw error.code === 'insufficient_chips' ? Object.assign(new Error(short, { cause: error }), { status: error.status, code: error.code }) : error; }
  };

  const row = raw => raw && ({ id: raw.id, organizerId: raw.organizer_id, organizerName: raw.organizer_name, userId: raw.user_id, userName: raw.user_name, quantity: raw.quantity, priceCashChips: raw.price_cash_chips, totalCashChips: raw.quantity * raw.price_cash_chips, state: raw.state, createdAt: raw.created_at, updatedAt: raw.updated_at });
  const NAMED = table => `SELECT r.*,o.nick organizer_name,u.nick user_name FROM ${table} r JOIN users o ON o.id=r.organizer_id JOIN users u ON u.id=r.user_id`;
  const select = (deal, id) => row(db.prepare(`${NAMED(deal.table)} WHERE r.id=?`).get(id));
  const dealsOf = ({ table }, userId) => db.prepare(`${NAMED(table)} WHERE (r.user_id=? OR r.organizer_id=?) AND (r.state='requested' OR r.id IN (SELECT id FROM ${table} WHERE (user_id=? OR organizer_id=?) AND state<>'requested' ORDER BY created_at DESC,id DESC LIMIT 100)) ORDER BY r.created_at DESC,r.id DESC`).all(userId, userId, userId, userId).map(row);

  const catalog = () => ({ enabled, stockCostCashChips: DIAMOND_STOCK_COST, useNotice: DIAMOND_USE_NOTICE });
  const offers = () => db.prepare(`SELECT d.organizer_id organizerId,u.nick organizerName,d.price_cash_chips priceCashChips,b.price_cash_chips buybackPriceCashChips FROM organizer_diamond_offers d LEFT JOIN organizer_diamond_buyback_prices b ON b.organizer_id=d.organizer_id JOIN users u ON u.id=d.organizer_id JOIN ${membershipSource(db)} m ON m.user_id=u.id AND m.role='organizer' WHERE COALESCE(u.banned,0)=0 AND u.deleted_at IS NULL AND ${NON_GUEST.replaceAll('login', 'u.login')} AND m.active=1 AND julianday(m.expires_at)>julianday(?) ORDER BY u.nick`).all(now()).filter(item => plugin.active(item.organizerId));
  const hasTable = name => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));

  /** $1 in chips is only known for a club that counts in points. */
  const suggestedPrice = organizerId => {
    if (!hasTable('organizer_club_chip_settings')) return DIAMOND_VALUE_CHIPS;
    const unit = db.prepare('SELECT chip_unit unit FROM organizer_club_chip_settings WHERE owner_id=?').get(organizerId)?.unit || 'PTS';
    return unit === 'PTS' ? DIAMOND_VALUE_CHIPS : null;
  };
  const list = userId => {
    active(userId);
    const slug = hasTable('organizer_club_slugs') ? '(SELECT slug FROM organizer_club_slugs WHERE owner_id=b.organizer_id)' : 'NULL';
    const balances = db.prepare(`SELECT b.organizer_id organizerId,o.nick organizerName,b.balance,${slug} clubSlug FROM organizer_diamond_balances b JOIN users o ON o.id=b.organizer_id WHERE b.user_id=? ORDER BY o.nick`).all(userId);
    const holds = organizerId => balances.some(item => item.organizerId === organizerId && item.balance > 0);
    return {
      ...catalog(),
      organizer: isOrganizer(userId) ? { stock: ledger.stock(userId), suggestedPriceCashChips: suggestedPrice(userId), plugin: plugin.view(userId), history: ledger.history(userId) } : null,
      // Only clubs the player belongs to, or whose Diamonds they still hold. An organizer also sees their own prices.
      offers: enabled ? offers().filter(({ organizerId }) => organizerId === userId || holds(organizerId) || clubs.canEnter(organizerId, userId)) : [],
      balances,
      requests: dealsOf(DEALS.sale, userId), buybacks: dealsOf(DEALS.buyback, userId),
    };
  };

  const offer = ({ userId, priceCashChips, buybackPriceCashChips }) => {
    requireEnabled(); trader(userId); whole(priceCashChips, 'priceCashChips');
    if (buybackPriceCashChips != null) whole(buybackPriceCashChips, 'buybackPriceCashChips');
    const save = (table, price) => db.prepare(`INSERT INTO ${table} VALUES(?,?,?) ON CONFLICT(organizer_id) DO UPDATE SET price_cash_chips=excluded.price_cash_chips,updated_at=excluded.updated_at`).run(userId, price, now());
    transaction(() => {
      save('organizer_diamond_offers', priceCashChips);
      if (buybackPriceCashChips === null) db.prepare('DELETE FROM organizer_diamond_buyback_prices WHERE organizer_id=?').run(userId);
      else if (buybackPriceCashChips !== undefined) save('organizer_diamond_buyback_prices', buybackPriceCashChips);
    });
    return offers().find(item => item.organizerId === userId);
  };

  const addPlugin = ({ userId, version }) => {
    requireEnabled(); const organizer = owner(userId);
    transaction(() => plugin.add(organizer, version));
    return plugin.view(userId);
  };
  const removePlugin = ({ userId }) => {
    const organizer = active(userId);
    transaction(() => plugin.remove(organizer));
    return plugin.view(userId);
  };

  const buyStock = ({ userId, quantity, key: purchaseKey }) => {
    requireEnabled(); trader(userId); whole(quantity, 'quantity', MAX_QUANTITY); key(purchaseKey);
    const cashChips = quantity * DIAMOND_STOCK_COST;
    return transaction(() => {
      const done = ledger.purchase(userId, purchaseKey);
      if (done && done.quantity !== quantity) fail('Idempotency key already used with different terms.', 409);
      if (!done) {
        assertMovementAllowed({ organizerId: userId, userId, kind: 'diamond_stock' });
        moveChips({ organizerId: userId, from: `wallet:${userId}`, to: 'burn', amount: cashChips, kind: 'diamond_stock', reference: `diamond-stock:${purchaseKey}` }, `You need ${cashChips} Cash Chips of your own for ${quantity} Diamonds.`);
        ledger.moveInTransaction({ organizerId: userId, userId, kind: 'stock_purchase', quantity, cashChips, reference: purchaseKey });
      }
      return { quantity, cashChips: done?.cashChips ?? cashChips, stock: ledger.stock(userId) };
    });
  };

  const open = (deal, { userId, organizerId, quantity, priceCashChips, key: dealKey }, check) => {
    requireEnabled(); active(userId); owner(organizerId);
    plugin.requireAdded(organizerId);
    if (userId === organizerId) fail('An organizer cannot trade Diamonds with themselves.');
    whole(quantity, 'quantity', MAX_QUANTITY); whole(priceCashChips, 'priceCashChips'); key(dealKey);
    if (quantity * priceCashChips > MAX_TOTAL) fail('The total is too large.');
    const price = check.access();
    return transaction(() => {
      const replay = db.prepare(`SELECT * FROM ${deal.table} WHERE user_id=? AND key=?`).get(userId, dealKey);
      if (replay) {
        if (replay.organizer_id !== organizerId || replay.quantity !== quantity || replay.price_cash_chips !== priceCashChips) fail('Idempotency key already used with different terms.', 409);
        return select(deal, replay.id);
      }
      check.first?.();
      const current = price.get(organizerId)?.price;
      if (current !== priceCashChips) fail(current ? 'Diamond price changed; refresh the offer.' : check.noPrice, 409);
      const stamp = now(), id = randomUUID();
      db.prepare(`INSERT INTO ${deal.table} VALUES(?,?,?,?,?,'requested',?,?,?)`).run(id, organizerId, userId, quantity, priceCashChips, dealKey, stamp, stamp);
      return select(deal, id);
    });
  };
  const request = terms => open(DEALS.sale, terms, {
    noPrice: 'This club does not sell Diamonds yet.',
    access: () => {
      if (!clubs.canEnter(terms.organizerId, terms.userId)) fail('Approved club membership required.', 403);
      return db.prepare('SELECT price_cash_chips price FROM organizer_diamond_offers WHERE organizer_id=?');
    },
  });
  // Holding the club's Diamonds is enough to offer them back, so nobody is left with them after leaving the club.
  const offerBack = terms => open(DEALS.buyback, terms, {
    noPrice: 'This club does not buy Diamonds back.',
    access: () => db.prepare('SELECT price_cash_chips price FROM organizer_diamond_buyback_prices WHERE organizer_id=?'),
    first: () => { if (ledger.held(terms.organizerId, terms.userId) < terms.quantity) fail('You do not hold that many Diamonds of this club.', 409); },
  });

  const settle = (kind, deal, item) => {
    const cashChips = item.quantity * item.price_cash_chips, player = `wallet:${item.user_id}`, organizer = `wallet:${item.organizer_id}`;
    assertMovementAllowed({ organizerId: item.organizer_id, userId: item.user_id, kind: deal.chipKind });
    ledger.moveInTransaction({ organizerId: item.organizer_id, userId: item.user_id, kind, quantity: item.quantity, cashChips, reference: item.id });
    const [from, to] = kind === 'sale' ? [player, organizer] : [organizer, player];
    moveChips({ organizerId: item.organizer_id, from, to, amount: cashChips, kind: deal.chipKind, reference: deal.chipReference(item.id) }, deal.short);
  };
  const act = (kind, operation) => ({ userId, id }) => {
    const deal = DEALS[kind], find = () => db.prepare(`SELECT * FROM ${deal.table} WHERE id=?`).get(id) || fail(`${deal.name} not found.`, 404);
    const existing = find();
    active(userId);
    if (operation === 'cancel' && userId !== existing.user_id) fail(`Only the player can cancel this ${deal.name}.`, 403);
    if (operation !== 'cancel' && userId !== existing.organizer_id) fail(`Only the organizer can decide this ${deal.name}.`, 403);
    if (operation === 'approve') {
      requireEnabled();
      if (existing.state === 'requested') {
        trader(userId); active(existing.user_id);
        if (kind === 'sale' && !clubs.canEnter(existing.organizer_id, existing.user_id)) fail('Approved club membership required.', 403);
      }
    }
    return transaction(() => {
      const item = find();
      if (item.state === RESULT[operation]) return select(deal, id);
      if (item.state !== 'requested') fail(`This ${deal.name} is already ${item.state}.`, 409);
      if (operation === 'approve') settle(kind, deal, item);
      db.prepare(`UPDATE ${deal.table} SET state=?,updated_at=? WHERE id=?`).run(RESULT[operation], now(), id);
      return select(deal, id);
    });
  };
  const actions = kind => ({ approve: act(kind, 'approve'), reject: act(kind, 'reject'), cancel: act(kind, 'cancel') });

  return { catalog, list, addPlugin, removePlugin, offer, buyStock, request, offerBack, requests: actions('sale'), buybacks: actions('buyback'), reconcile: ledger.reconcile, supply: ledger.supply };
}
