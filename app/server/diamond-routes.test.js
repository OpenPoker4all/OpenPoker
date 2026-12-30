import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { readClose } from './daily-close-read.js';
import { DIAMOND_PLUGIN_ID, DIAMOND_TERMS, DIAMOND_USE_NOTICE } from './diamond-plugin.js';
import { createDiamondRoutes } from './diamond-routes.js';
import { createOrganizerChips } from './organizer-chips.js';
import { openFixtureDb, startServer } from './test-helpers.js';

const url = path => new URL('http://x/api/marketplace/diamonds' + path), API = '/api/marketplace/diamonds';

test('every write uses the signed-in person and refuses extra fields', async () => {
  const calls = [], record = name => body => { calls.push([name, body]); return {}; }, acts = name => ({ approve: record(`${name}.approve`), reject: record(`${name}.reject`), cancel: record(`${name}.cancel`) });
  const diamonds = { catalog: () => ({ enabled: true }), list: id => ({ id }), addPlugin: record('addPlugin'), removePlugin: record('removePlugin'), offer: record('offer'), buyStock: record('buyStock'), request: record('request'), offerBack: record('offerBack'), requests: acts('requests'), buybacks: acts('buybacks') };
  let body, required = 0;
  const route = createDiamondRoutes({ diamonds, json: (res, _status, data) => { res.data = data; }, requireUser: () => { required++; return { id: 7 }; }, readBody: async () => body });
  const deal = { organizerId: 1, quantity: 2, priceCashChips: 5, key: 'request-key' };
  for (const [path, name, terms] of [['/plugin', 'addPlugin', { version: 'v' }], ['/plugin/remove', 'removePlugin', {}], ['/offers', 'offer', { priceCashChips: 5, buybackPriceCashChips: null }], ['/stock', 'buyStock', { quantity: 1, key: 'stock-key' }], ['/requests', 'request', deal], ['/buybacks', 'offerBack', deal],
    ['/requests/abc/approve', 'requests.approve', {}], ['/buybacks/abc/cancel', 'buybacks.cancel', {}]]) {
    body = terms; await route({ method: 'POST' }, {}, url(path));
    assert.deepEqual(calls.pop(), [name, { ...terms, userId: 7, ...(path.includes('abc') ? { id: 'abc' } : {}) }]);
    body = { ...terms, userId: 99 }; await assert.rejects(() => route({ method: 'POST' }, {}, url(path)), { status: 400 });
  }
  body = {}; for (const path of ['/toString', '/requests/abc/delete', '/other']) await assert.rejects(() => route({ method: 'POST' }, {}, url(path)), { status: 404 });
  required = 0; await route({ method: 'GET' }, {}, url('')); assert.equal(required, 0);
  const me = {}; await route({ method: 'GET' }, me, url('/me')); assert.equal(me.data.id, 7); assert.equal(required, 1);
});

test('on a real server, simultaneous clicks buy, sell and buy back once, and the daily close balances', async t => {
  const srv = await startServer({ env: { GGPOKER_DIAMONDS: 'on', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_USAGE_BILLING: 'enforce' } });
  t.after(async () => { await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); });
  const join = async login => (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'disposable-pass-1' } })).data;
  const owner = await join('gem_owner'), player = await join('gem_player'), club = owner.user.id, me = player.user.id;
  const db = openFixtureDb(srv.dataDir); t.after(() => db.close());
  db.prepare("INSERT INTO organizer_billing_memberships VALUES(?,'organizer',1,'2099-01-01T00:00:00.000Z')").run(club);
  const chips = createOrganizerChips({ db }); db.exec('BEGIN IMMEDIATE'); chips.grantMembership({ organizerId: club, reference: 'gem-grant' }); db.exec('COMMIT');
  chips.transfer({ organizerId: club, fromUserId: club, toUserId: me, amount: 10_000, idempotencyKey: 'gem-start' });
  const send = (who, path, body = {}) => srv.post(API + path, { token: who.token, body });
  const twice = async (who, path, body) => { const results = await Promise.all([send(who, path, body), send(who, path, body)]); for (const result of results) assert.equal(result.status, 200, JSON.stringify(result.data)); return results[0].data; };
  const { products } = (await srv.get('/api/marketplace')).data, listed = products.find(product => product.id === DIAMOND_PLUGIN_ID);
  assert.equal(listed.creator, products.find(product => product.id === 'casino-blackjack').creator, 'the same creator as the casino plug-ins');
  assert.equal(listed.creator, 'DansiDanutz'); assert.equal(listed.pricing, 'free'); assert.ok(!('play_path' in listed));
  assert.ok(listed.description.startsWith(DIAMOND_USE_NOTICE)); assert.equal((await srv.get(API)).data.useNotice, DIAMOND_USE_NOTICE);
  assert.equal((await send(owner, '/stock', { quantity: 1, key: 'stock-early' })).status, 409);
  await twice(owner, '/plugin', { version: DIAMOND_TERMS.version });
  const shelf = (await srv.get(`/api/organizers/${club}/library`, { token: owner.token })).data.plugins;
  assert.equal(shelf.find(item => item.id === DIAMOND_PLUGIN_ID).creator, 'DansiDanutz', 'the club shelf names the creator too');
  assert.equal((await send(owner, '/offers', { priceCashChips: 500, buybackPriceCashChips: 400 })).status, 200);
  const ask = key => send(player, '/requests', { organizerId: club, quantity: 2, priceCashChips: 500, key });
  assert.equal((await ask('request-early')).status, 403, 'not a member yet');
  db.prepare("INSERT INTO organizer_club_members(organizer_id,user_id,status,created_at,updated_at) VALUES(?,?,'approved','2026-01-01','2026-01-01')").run(club, me);
  await twice(owner, '/stock', { quantity: 3, key: 'stock-race' });
  const sale = await twice(player, '/requests', { organizerId: club, quantity: 2, priceCashChips: 500, key: 'request-race' });
  const other = (await ask('request-two')).data;
  // Both sales want 2 of the 3 Diamonds: whichever comes second finds too few.
  const race = await Promise.all([sale, sale, other].map(({ id }) => send(owner, `/requests/${id}/approve`)));
  assert.deepEqual(race.map(result => result.status).sort(), race[0].status === 200 ? [200, 200, 409] : [200, 409, 409]);
  const back = await twice(player, '/buybacks', { organizerId: club, quantity: 1, priceCashChips: 400, key: 'buyback-race' });
  await twice(owner, `/buybacks/${back.id}/approve`);
  const account = (await srv.get(`${API}/me`, { token: player.token })).data;
  assert.equal(account.balances[0].balance, 1); assert.equal(chips.balance(club, me), 10_000 - 1_000 + 400); assert.equal(chips.balance(club, club), 90_000 - 28_500 + 1_000 - 400);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM organizer_diamond_movements').get().n, 3);
  const book = readClose(db).books.find(entry => entry.book === 'diamonds'); assert.deepEqual([book.held, book.gaps], [3, []]);
});

test('where the chip economy is off, the plug-in is not in the catalog and cannot be added', async t => {
  const srv = await startServer(); t.after(async () => { await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); });
  const { token, user } = (await srv.post('/api/auth/register', { body: { login: 'gem_off', nick: 'gem_off', password: 'disposable-pass-1' } })).data;
  const db = openFixtureDb(srv.dataDir); t.after(() => db.close());
  db.prepare("INSERT INTO organizer_billing_memberships VALUES(?,'organizer',1,'2099-01-01T00:00:00.000Z')").run(user.id);
  assert.ok(!(await srv.get('/api/marketplace')).data.products.some(product => product.id === DIAMOND_PLUGIN_ID));
  assert.equal((await srv.post('/api/marketplace/requests', { token, body: { product_id: DIAMOND_PLUGIN_ID } })).status, 404);
  assert.equal((await srv.post(`${API}/plugin`, { token, body: { version: DIAMOND_TERMS.version } })).status, 409);
});
