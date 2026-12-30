import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DIAMOND_PLUGIN_ID, DIAMOND_TERMS } from './diamond-plugin.js';
import { createDiamonds, DIAMOND_STOCK_COST } from './diamonds.js';
import { ensureMarketplaceSchema } from './marketplace.js';
import { createOrganizerChips } from './organizer-chips.js';

const AT = '2026-01-01T00:00:00.000Z', OWNER = 1, PLAYER = 2, STRANGER = 3, GUEST = 4, OTHER = 5;

/** Two clubs with the real Cash Chip ledger. Each organizer starts with 100,000 chips; the player holds 10,000 of each club. */
function fixture({ ready = true, before = () => {} } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,login TEXT,nick TEXT,banned INTEGER DEFAULT 0,deleted_at TEXT);
    CREATE TABLE audit_log(id INTEGER PRIMARY KEY,actor TEXT,action TEXT,detail TEXT);
    CREATE TABLE organizer_billing_memberships(user_id INTEGER,role TEXT,active INTEGER,expires_at TEXT);
    CREATE TABLE organizer_club_chip_settings(owner_id INTEGER PRIMARY KEY,chip_unit TEXT);
    INSERT INTO users(id,login,nick) VALUES(1,'owner','Owner'),(2,'player','Player'),(3,'stranger','Stranger'),(4,'guest_12345678-abc','Guest'),(5,'other','Other');
    INSERT INTO organizer_billing_memberships VALUES(1,'organizer',1,'2099-01-01T00:00:00.000Z'),(5,'organizer',1,'2099-01-01T00:00:00.000Z');`);
  ensureMarketplaceSchema(db);
  const chips = createOrganizerChips({ db, now: () => Date.parse(AT) }), members = new Set([`${OWNER}:${PLAYER}`, `${OTHER}:${PLAYER}`]);
  for (const id of [OWNER, OTHER]) {
    db.exec('BEGIN'); chips.grantMembership({ organizerId: id, reference: 'start' }); db.exec('COMMIT');
    chips.move({ organizerId: id, from: `wallet:${id}`, to: `wallet:${PLAYER}`, amount: 10_000, kind: 'transfer', reference: 'start' });
  }
  before(db);
  const state = { blocked: false };
  const make = (options = {}) => createDiamonds({ db, chips, now: () => AT, clubs: { canEnter: (club, user) => club === user || members.has(`${club}:${user}`) },
    assertMovementAllowed: () => { if (state.blocked) throw Object.assign(new Error('Active session credit blocks this movement.'), { status: 409 }); }, ...options });
  const service = make();
  if (ready) for (const id of [OWNER, OTHER]) service.addPlugin({ userId: id, version: DIAMOND_TERMS.version });
  let n = 0;
  const next = () => `test-key-${++n}`;
  return { db, service, make, members, state,
    chips: (user, club = OWNER) => chips.balance(club, user), burned: (club = OWNER) => chips.supply(club).burned,
    stock: (club = OWNER) => service.supply(club).stock, held: (user = PLAYER, club = OWNER) => service.list(user).balances.find(row => row.organizerId === club)?.balance || 0,
    prices: (priceCashChips, buybackPriceCashChips, userId = OWNER) => service.offer({ userId, priceCashChips, buybackPriceCashChips }),
    buy: (quantity, key = next(), userId = OWNER) => service.buyStock({ userId, quantity, key }),
    ask: (quantity, priceCashChips, key = next(), organizerId = OWNER, userId = PLAYER) => service.request({ userId, organizerId, quantity, priceCashChips, key }),
    sellBack: (quantity, priceCashChips, key = next(), organizerId = OWNER, userId = PLAYER) => service.offerBack({ userId, organizerId, quantity, priceCashChips, key }) };
}
const refused = (work, status, message) => assert.throws(work, error => { assert.equal(error.status, status, error.message); if (message) assert.match(error.message, message); return true; });

test('an organizer buys stock at 5% below $1; a retry or double click buys once', () => {
  const f = fixture();
  assert.equal(DIAMOND_STOCK_COST, 9_500);
  assert.deepEqual(f.buy(3, 'stock-key-1'), { quantity: 3, cashChips: 28_500, stock: 3 });
  assert.deepEqual(f.buy(3, 'stock-key-1'), { quantity: 3, cashChips: 28_500, stock: 3 });
  refused(() => f.buy(4, 'stock-key-1'), 409);
  assert.equal(f.chips(OWNER), 90_000 - 28_500); assert.equal(f.burned(), 28_500); assert.equal(f.stock(), 3);
  assert.equal(f.buy(3, 'stock-key-1', OTHER).stock, 3, 'the same key in another club is another purchase');
  refused(() => f.buy(7), 402, /66500 Cash Chips of your own/);
  for (const quantity of [0, -1, 1.5, '2', 10_001]) refused(() => f.buy(quantity), 400);
  refused(() => f.buy(1, 'short'), 400);
  assert.equal(f.stock(), 3); assert.deepEqual(f.service.reconcile(), []);
});

test('a player cannot buy stock, and nobody buys from a club they are not in', () => {
  const f = fixture(); f.prices(500);
  refused(() => f.buy(1, 'player-stock', PLAYER), 403);
  refused(() => f.ask(1, 500, 'stranger-1', OWNER, STRANGER), 403);
  refused(() => f.ask(1, 500, 'guest-key-1', OWNER, GUEST), 403);
  refused(() => f.ask(1, 500, 'own-club-1', OWNER, OWNER), 400);
  refused(() => f.service.list(GUEST), 403);
  assert.deepEqual(f.service.list(STRANGER).offers, [], 'other clubs are not shown');
  assert.deepEqual(f.service.list(PLAYER).offers.map(offer => offer.organizerId), [OWNER]);
  assert.equal(f.service.catalog().offers, undefined, 'and not to visitors');
});

test('a sale moves chips to the organizer and Diamonds from stock to the player, once', () => {
  const f = fixture(); f.prices(500); f.buy(5);
  const request = f.ask(2, 500, 'sale-key-1');
  assert.equal(f.ask(2, 500, 'sale-key-1').id, request.id);
  refused(() => f.ask(3, 500, 'sale-key-1'), 409);
  assert.equal(f.chips(PLAYER), 10_000, 'asking moves nothing');
  const owner = f.chips(OWNER);
  for (let i = 0; i < 2; i++) assert.equal(f.service.requests.approve({ userId: OWNER, id: request.id }).state, 'approved');
  assert.equal(f.chips(PLAYER), 9_000); assert.equal(f.chips(OWNER), owner + 1_000); assert.equal(f.burned(), 5 * DIAMOND_STOCK_COST, 'a sale burns nothing');
  assert.equal(f.stock(), 3); assert.equal(f.held(), 2);
  assert.deepEqual(f.service.reconcile(), []);
});

test('a buy-back moves Diamonds to stock and chips to the player, once', () => {
  const f = fixture(); f.prices(500, 400); f.buy(5); f.service.requests.approve({ userId: OWNER, id: f.ask(4, 500).id });
  const player = f.chips(PLAYER), owner = f.chips(OWNER), offer = f.sellBack(3, 400, 'back-key-1');
  assert.equal(f.sellBack(3, 400, 'back-key-1').id, offer.id);
  assert.equal(offer.totalCashChips, 1_200); assert.equal(f.held(), 4, 'offering moves nothing');
  for (let i = 0; i < 2; i++) assert.equal(f.service.buybacks.approve({ userId: OWNER, id: offer.id }).state, 'approved');
  assert.equal(f.held(), 1); assert.equal(f.stock(), 4); assert.equal(f.chips(PLAYER), player + 1_200); assert.equal(f.chips(OWNER), owner - 1_200);
  assert.deepEqual(f.service.reconcile(), []);
});

test('no buy-back price means no buy-back, and only Diamonds of that club can be offered', () => {
  const f = fixture(); f.prices(500); f.buy(2); f.service.requests.approve({ userId: OWNER, id: f.ask(2, 500).id });
  refused(() => f.sellBack(1, 400), 409, /does not buy Diamonds back/);
  assert.equal(f.prices(500, 400).buybackPriceCashChips, 400);
  assert.equal(f.prices(600).buybackPriceCashChips, 400, 'left out, it stays');
  assert.equal(f.prices(600, null).buybackPriceCashChips, null);
  refused(() => f.sellBack(1, 400), 409, /does not buy Diamonds back/);
  f.prices(500, 400, OTHER);
  refused(() => f.sellBack(1, 400, undefined, OTHER), 409, /do not hold that many/);
  f.prices(600, 400); refused(() => f.sellBack(3, 400), 409, /do not hold that many/);
  f.members.clear();
  assert.equal(f.service.list(PLAYER).offers.length, 1, 'someone who left still sees the club whose Diamonds they hold');
  assert.equal(f.sellBack(2, 400).state, 'requested');
});

test('a request and an offer keep the price they were made at', () => {
  const f = fixture(); f.prices(500, 400); f.buy(4);
  const request = f.ask(2, 500, 'price-key-1'); f.prices(900, 100);
  assert.equal(f.ask(2, 500, 'price-key-1').id, request.id, 'a retry after the change is the same request');
  refused(() => f.ask(1, 500), 409, /price changed/);
  f.service.requests.approve({ userId: OWNER, id: request.id }); assert.equal(f.chips(PLAYER), 9_000);
  const offer = f.sellBack(1, 100); f.prices(900, null);
  f.service.buybacks.approve({ userId: OWNER, id: offer.id }); assert.equal(f.chips(PLAYER), 9_100);
});

test('short stock, short chips and session credit refuse everything and move nothing', () => {
  const f = fixture(); f.prices(6_000, 50_000); f.buy(2);
  const snapshot = () => [f.chips(OWNER), f.chips(PLAYER), f.stock(), f.held(), f.service.list(OWNER).organizer.history.length];
  const many = f.ask(3, 6_000), poor = f.ask(2, 6_000), start = snapshot();
  refused(() => f.service.requests.approve({ userId: OWNER, id: many.id }), 409, /not enough Diamonds in stock/);
  refused(() => f.service.requests.approve({ userId: OWNER, id: poor.id }), 402, /player does not have enough/);
  assert.deepEqual(snapshot(), start);
  const one = f.ask(1, 6_000); f.state.blocked = true;
  refused(() => f.service.requests.approve({ userId: OWNER, id: one.id }), 409, /session credit/); refused(() => f.buy(1), 409, /session credit/);
  f.state.blocked = false; assert.deepEqual(snapshot(), start);
  f.service.requests.approve({ userId: OWNER, id: one.id }); f.buy(5); // 28,500 chips are left; the buy-back needs 50,000.
  const offer = f.sellBack(1, 50_000), second = f.sellBack(1, 50_000), before = snapshot();
  refused(() => f.service.buybacks.approve({ userId: OWNER, id: offer.id }), 402, /You do not have enough/);
  assert.deepEqual(snapshot(), before);
  f.prices(6_000, 1); const cheap = f.sellBack(1, 1); f.service.buybacks.approve({ userId: OWNER, id: cheap.id });
  refused(() => f.service.buybacks.approve({ userId: OWNER, id: second.id }), 409, /player does not hold enough/);
  assert.deepEqual(f.service.reconcile(), []);
});

test('cancel and reject move nothing, belong to the right person, and are final', () => {
  const f = fixture(); f.prices(500, 400); f.buy(3); f.service.requests.approve({ userId: OWNER, id: f.ask(2, 500).id });
  const before = [f.chips(OWNER), f.chips(PLAYER), f.stock(), f.held()];
  for (const [kind, open] of [['requests', () => f.ask(1, 500)], ['buybacks', () => f.sellBack(1, 400)]]) {
    const act = (operation, userId, deal) => f.service[kind][operation]({ userId, id: deal.id }), first = open(), second = open();
    for (const [operation, userId] of [['cancel', OWNER], ['cancel', STRANGER], ['reject', PLAYER], ['approve', PLAYER], ['approve', OTHER]]) refused(() => act(operation, userId, first), 403);
    for (let i = 0; i < 2; i++) { assert.equal(act('cancel', PLAYER, first).state, 'cancelled'); assert.equal(act('reject', OWNER, second).state, 'rejected'); }
    refused(() => act('approve', OWNER, first), 409); refused(() => act('cancel', PLAYER, second), 409);
    refused(() => f.service[kind].approve({ userId: OWNER, id: 'none' }), 404);
  }
  assert.deepEqual([f.chips(OWNER), f.chips(PLAYER), f.stock(), f.held()], before);
});

test('an earlier open request keeps its price and is served from stock; earlier balances stay valid', () => {
  const f = fixture({ before: db => {
    // What the version before stock left behind: an issued balance and an open request.
    db.exec(`CREATE TABLE organizer_diamond_requests(id TEXT PRIMARY KEY,organizer_id INTEGER NOT NULL,user_id INTEGER NOT NULL,quantity INTEGER NOT NULL,price_cash_chips INTEGER NOT NULL,state TEXT NOT NULL,key TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(user_id,key));
      CREATE TABLE organizer_diamond_balances(organizer_id INTEGER NOT NULL,user_id INTEGER NOT NULL,balance INTEGER NOT NULL,PRIMARY KEY(organizer_id,user_id));
      CREATE TABLE organizer_diamond_issuances(request_id TEXT PRIMARY KEY,organizer_id INTEGER NOT NULL,user_id INTEGER NOT NULL,quantity INTEGER NOT NULL,created_at TEXT NOT NULL);
      INSERT INTO organizer_diamond_requests VALUES('open',1,2,2,2500,'requested','earlier-open','${AT}','${AT}');
      INSERT INTO organizer_diamond_balances VALUES(1,2,3); INSERT INTO organizer_diamond_issuances VALUES('done',1,2,3,'${AT}');`);
  } });
  assert.equal(f.held(), 3); assert.deepEqual(f.service.reconcile(), []);
  refused(() => f.service.requests.approve({ userId: OWNER, id: 'open' }), 409, /not enough Diamonds in stock/);
  f.buy(2); f.prices(9_999, 100);
  assert.equal(f.service.requests.approve({ userId: OWNER, id: 'open' }).totalCashChips, 5_000);
  f.service.buybacks.approve({ userId: OWNER, id: f.sellBack(4, 100).id });
  assert.deepEqual(f.service.supply(OWNER), { bought: 2, issuedEarlier: 3, stock: 4, players: 1 });
  assert.deepEqual(f.service.reconcile(), []);
});

test('after a mixed run, bought plus issued earlier equals stock plus players, and drift is found', () => {
  const f = fixture();
  for (const club of [OWNER, OTHER]) { f.prices(300, 200, club); f.buy(6, undefined, club); }
  for (let i = 0; i < 12; i++) {
    const club = i % 2 ? OWNER : OTHER, quantity = 1 + i % 3, sale = f.ask(quantity, 300, undefined, club);
    if (i % 4 === 3) f.service.requests.reject({ userId: club, id: sale.id });
    else try { f.service.requests.approve({ userId: club, id: sale.id }); } catch (error) { assert.match(error.message, /stock/); }
    if (f.held(PLAYER, club)) f.service.buybacks.approve({ userId: club, id: f.sellBack(1, 200, undefined, club).id });
  }
  for (const club of [OWNER, OTHER]) { const { bought, issuedEarlier, stock, players } = f.service.supply(club); assert.equal(bought + issuedEarlier, stock + players); assert.equal(bought, 6); }
  assert.deepEqual(f.service.reconcile(), []);
  f.db.exec('UPDATE organizer_diamond_stock SET balance=balance+1 WHERE organizer_id=1');
  assert.deepEqual(f.service.reconcile().map(({ organizerId, account, held, recorded }) => [organizerId, account, held - recorded]), [[OWNER, 'stock', 1]]);
  for (const sql of ['UPDATE organizer_diamond_movements SET quantity=1', 'DELETE FROM organizer_diamond_movements', 'DELETE FROM organizer_diamond_acceptances', "UPDATE organizer_diamond_acceptances SET accepted_at='x'"]) assert.throws(() => f.db.exec(sql), /immutable/);
  assert.throws(() => f.db.exec('UPDATE organizer_diamond_stock SET balance=-1'), /CHECK/);
});

test('without the plug-in every write is refused and nothing is shown; one club does not open another', () => {
  const f = fixture({ ready: false });
  for (const work of [() => f.prices(500), () => f.buy(1), () => f.ask(1, 500), () => f.sellBack(1, 500)]) refused(work, 409, /does not have the Diamond plug-in/);
  f.service.addPlugin({ userId: OTHER, version: DIAMOND_TERMS.version });
  assert.equal(f.prices(500, null, OTHER).priceCashChips, 500);
  refused(() => f.prices(500), 409, /plug-in/);
  assert.deepEqual(f.service.list(PLAYER).offers.map(offer => offer.organizerId), [OTHER]);
  assert.equal(f.service.list(OWNER).organizer.plugin.added, false);
  refused(() => f.service.addPlugin({ userId: PLAYER, version: DIAMOND_TERMS.version }), 403);
});

test('adding the plug-in accepts one statement once; a new version asks again', () => {
  const f = fixture({ ready: false }), rows = () => f.db.prepare('SELECT organizer_id,version,accepted_at FROM organizer_diamond_acceptances ORDER BY version').all().map(row => ({ ...row }));
  refused(() => f.service.addPlugin({ userId: OWNER, version: 'something-else' }), 409, /statement has changed/);
  assert.deepEqual(rows(), []); refused(() => f.buy(1), 409);
  for (let i = 0; i < 2; i++) assert.equal(f.service.addPlugin({ userId: OWNER, version: DIAMOND_TERMS.version }).terms.accepted, true);
  assert.deepEqual(rows(), [{ organizer_id: OWNER, version: DIAMOND_TERMS.version, accepted_at: AT }]);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='diamond_plugin_add'").get().n, 1);
  f.prices(500); f.buy(2); const first = f.ask(1, 500), second = f.ask(1, 500);
  const newer = f.make({ terms: { version: 'zz-next', text: 'New text.' } });
  for (const work of [() => newer.offer({ userId: OWNER, priceCashChips: 1 }), () => newer.buyStock({ userId: OWNER, quantity: 1, key: 'newer-stock' }), () => newer.requests.approve({ userId: OWNER, id: first.id })]) refused(work, 409, /new statement/);
  assert.equal(newer.requests.reject({ userId: OWNER, id: second.id }).state, 'rejected', 'rejecting needs no acceptance');
  newer.addPlugin({ userId: OWNER, version: 'zz-next' });
  assert.equal(newer.requests.approve({ userId: OWNER, id: first.id }).state, 'approved'); assert.equal(rows().length, 2);
});

test('removing the plug-in stops trading and keeps stock, balances and history', () => {
  const f = fixture(); f.prices(500, 400); f.buy(4); f.service.requests.approve({ userId: OWNER, id: f.ask(2, 500).id });
  const sale = f.ask(1, 500), back = f.sellBack(1, 400), sold = f.sellBack(1, 400);
  f.service.removePlugin({ userId: OWNER }); f.service.removePlugin({ userId: OWNER });
  for (const work of [() => f.prices(1), () => f.buy(1), () => f.ask(1, 500), () => f.sellBack(1, 400), () => f.service.requests.approve({ userId: OWNER, id: sale.id }), () => f.service.buybacks.approve({ userId: OWNER, id: back.id })]) refused(work, 409, /plug-in/);
  assert.equal(f.service.requests.reject({ userId: OWNER, id: sale.id }).state, 'rejected'); assert.equal(f.service.buybacks.cancel({ userId: PLAYER, id: back.id }).state, 'cancelled');
  assert.deepEqual(f.service.list(PLAYER).offers, []); assert.equal(f.held(), 2); assert.equal(f.stock(), 2); assert.deepEqual(f.service.reconcile(), []);
  f.service.addPlugin({ userId: OWNER, version: DIAMOND_TERMS.version });
  assert.equal(f.service.list(OWNER).organizer.history.length, 2); assert.equal(f.service.buybacks.approve({ userId: OWNER, id: sold.id }).state, 'approved');
});

test('an administrator can take the plug-in away, and the organizer cannot add it back', () => {
  const f = fixture();
  f.db.prepare("UPDATE marketplace_entitlements SET status='revoked' WHERE product_id=? AND user_id=1").run(DIAMOND_PLUGIN_ID);
  refused(() => f.buy(1), 409, /plug-in/); refused(() => f.service.addPlugin({ userId: OWNER, version: DIAMOND_TERMS.version }), 403, /administrator/);
  f.db.prepare("UPDATE marketplace_products SET status='archived' WHERE id=?").run(DIAMOND_PLUGIN_ID);
  refused(() => f.buy(1, undefined, OTHER), 409, /plug-in/);
});

test('while Diamonds are off, only cancelling and rejecting work', () => {
  const f = fixture(); f.prices(500, 400); f.buy(4); f.service.requests.approve({ userId: OWNER, id: f.ask(2, 500).id });
  const sales = [f.ask(1, 500), f.ask(1, 500)], backs = [f.sellBack(1, 400), f.sellBack(1, 400)], off = f.make({ enabled: false });
  for (const work of [() => off.addPlugin({ userId: OWNER, version: DIAMOND_TERMS.version }), () => off.offer({ userId: OWNER, priceCashChips: 1 }), () => off.buyStock({ userId: OWNER, quantity: 1, key: 'while-off-1' }),
    () => off.request({ userId: PLAYER, organizerId: OWNER, quantity: 1, priceCashChips: 500, key: 'while-off-2' }), () => off.offerBack({ userId: PLAYER, organizerId: OWNER, quantity: 1, priceCashChips: 400, key: 'while-off-3' }),
    () => off.requests.approve({ userId: OWNER, id: sales[0].id }), () => off.buybacks.approve({ userId: OWNER, id: backs[0].id })]) refused(work, 409, /switched off/);
  assert.deepEqual(off.list(PLAYER).offers, []); assert.equal(off.list(PLAYER).balances[0].balance, 2);
  assert.equal(off.requests.cancel({ userId: PLAYER, id: sales[0].id }).state, 'cancelled'); assert.equal(off.requests.reject({ userId: OWNER, id: sales[1].id }).state, 'rejected');
  assert.equal(off.buybacks.cancel({ userId: PLAYER, id: backs[0].id }).state, 'cancelled'); assert.equal(off.buybacks.reject({ userId: OWNER, id: backs[1].id }).state, 'rejected');
});

test('an expired organizer can reject but not trade', () => {
  const f = fixture(); f.prices(500); f.buy(1); const [first, second] = [f.ask(1, 500), f.ask(1, 500)];
  f.db.exec("UPDATE organizer_billing_memberships SET expires_at='2000-01-01T00:00:00.000Z'");
  refused(() => f.service.requests.approve({ userId: OWNER, id: first.id }), 403); refused(() => f.buy(1), 403); refused(() => f.ask(1, 500), 403);
  assert.equal(f.service.requests.reject({ userId: OWNER, id: second.id }).state, 'rejected'); assert.deepEqual(f.service.list(PLAYER).offers, []);
});

test('totals have a limit, and $1 is suggested in chips only for a club that uses points', () => {
  const f = fixture(); refused(() => f.prices(9_000_000_001), 400); refused(() => f.prices(5, 0), 400); f.prices(9_000_000_000); refused(() => f.ask(2, 9_000_000_000), 400, /too large/);
  assert.equal(f.service.list(OWNER).organizer.suggestedPriceCashChips, 10_000);
  f.db.exec("INSERT INTO organizer_club_chip_settings VALUES(1,'EUR')");
  assert.equal(f.service.list(OWNER).organizer.suggestedPriceCashChips, null);
});

test('open requests are always listed, however many finished ones are newer', () => {
  const f = fixture(); f.prices(1); const pending = Array.from({ length: 105 }, () => f.ask(1, 1).id);
  for (let i = 0; i < 105; i++) f.service.requests.cancel({ userId: PLAYER, id: f.ask(1, 1).id });
  for (const userId of [OWNER, PLAYER]) { const rows = f.service.list(userId).requests; assert.equal(rows.filter(row => row.state === 'requested').length, 105); assert.equal(rows.filter(row => row.state === 'cancelled').length, 100); assert.ok(rows.some(row => row.id === pending[0])); }
});
