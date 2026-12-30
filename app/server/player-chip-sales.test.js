// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';
import { playerChipSales } from './player-chip-sales.js';
import { createOrganizerFundingRoutes } from './organizer-funding-routes.js';
import { createOrganizerSessionCreditRoutes } from './organizer-session-credit-routes.js';
import { createOrganizerChipRoutes } from './organizer-chip-routes.js';

const refused = (error) => error.status === 409 && error.code === 'player_chip_sales_off';

test('chip sales are off unless the operator turns them on, and a typo stops the server', () => {
  assert.equal(playerChipSales({}), false);
  assert.equal(playerChipSales({ GGPOKER_PLAYER_CHIP_SALES: 'on' }), true);
  assert.throws(() => playerChipSales({ GGPOKER_PLAYER_CHIP_SALES: 'yes' }), /off or on/);
});

function harness(create, base, extra) {
  const calls = []; let result;
  const route = create({ db: {}, mode: 'enforce', requireUser: (req) => ({ id: req.actor }), readBody: async (req) => req.body,
    json: (_res, status, body) => { result = { status, body }; }, ...extra(calls) });
  return { calls, call: async (path, body, actor = 7) => { result = undefined; await route({ method: 'POST', body, actor }, {}, new URL(`http://test${base}${path}`)); return result; } };
}
const provider = { ready: async () => true, linkForRequest: async () => 'link', payment: async () => ({ id: 'p' }) };

test('a new price or paid offer is refused; a free transfer and an earlier offer still work', async () => {
  const row = { id: 'r', organizerId: 7, userId: 8, state: 'requested' };
  const f = harness(createOrganizerFundingRoutes, '/api/marketplace/chips/funding', (calls) => ({ providers: { forOrganizer: () => provider },
    funding: { get: () => row, ...Object.fromEntries(['setPrice', 'offer', 'credit', 'attachLink', 'settle'].map((name) => [name, () => (calls.push(name), row)])) } }));
  await assert.rejects(f.call('/price', { cents: 5 }), refused);
  await assert.rejects(f.call('/r/offer', { feeCents: 500 }), refused);
  assert.deepEqual(f.calls, []);
  await f.call('/r/credit', {});
  row.state = 'offered';
  await f.call('/r/offer', { feeCents: 500 });
  await f.call('/r/verify', { paymentId: 'p' }, 8);
  assert.deepEqual(f.calls, ['credit', 'offer', 'attachLink', 'settle']);
});

test('a new chip loan is refused; a proposal can be declined and an active one ended and paid', async () => {
  const row = { id: 's', organizerId: 7, userId: 8, state: 'proposed' };
  const f = harness(createOrganizerSessionCreditRoutes, '/api/marketplace/chips/session-credit', (calls) => ({ providers: { forOrganizer: () => provider },
    sessionCredit: { get: () => row, ...Object.fromEntries(['propose', 'accept', 'decline', 'finish', 'attachLink', 'settle'].map((name) => [name, () => (calls.push(name), row)])) } }));
  await assert.rejects(f.call('', { fundingRequestId: 'r', feeCents: 500 }), refused);
  await assert.rejects(f.call('/s/accept', {}, 8), refused);
  assert.deepEqual(f.calls, []);
  await f.call('/s/decline', {}, 8);
  row.state = 'active'; await f.call('/s/finish', {}, 8);
  row.state = 'awaiting_payment'; row.dueCents = 5; row.usedChips = 5; await f.call('/s/link', {}, 8);
  await f.call('/s/verify', { paymentId: 'p' }, 8);
  assert.deepEqual(f.calls, ['decline', 'finish', 'attachLink', 'settle']);
});

test('a new cash-out is refused; every step of an earlier one still works', async () => {
  const f = harness(createOrganizerChipRoutes, '/api/marketplace/chips/buybacks', (calls) => ({
    events: Object.fromEntries(['request', 'accept', 'report', 'confirm', 'cancel', 'reject'].map((name) => [`${name}Buyback`, () => (calls.push(name), {})])) }));
  await assert.rejects(f.call('', { organizerId: 7, amount: 5, key: 'k' }, 8), refused);
  assert.deepEqual(f.calls, []);
  for (const step of ['accept', 'report', 'confirm', 'cancel', 'reject']) await f.call(`/b/${step}`, {});
  assert.deepEqual(f.calls, ['accept', 'report', 'confirm', 'cancel', 'reject']);
});

test('a server with no setting refuses the money routes and keeps free chips working', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  try {
    const chips = '/api/marketplace/chips', admin = await srv.login('admin', 'admin123');
    const join = async (login) => (await srv.post('/api/auth/register', { body: { login, nick: login, password: `${login}-password` } })).data;
    const owner = await join('free_owner'), player = await join('free_player');
    const post = (path, token, body) => srv.post(path, { token, body });
    assert.equal((await post('/api/admin/marketplace/billing/credits', admin, { userId: owner.user.id, amountCents: 5000, reference: 'free-chips' })).status, 200);
    assert.equal((await post('/api/marketplace/billing/subscribe', owner.token, { role: 'organizer', idempotencyKey: 'free-member' })).status, 200);
    assert.equal((await post(`${chips}/transfer`, owner.token, { organizerId: owner.user.id, toUserId: player.user.id, amount: 500, key: 'gift' })).status, 200);
    const cashOut = { organizerId: owner.user.id, amount: 100, paymentAmount: '1', paymentCurrency: 'USDT', paymentDetails: 'wallet', key: 'out' };
    assert.equal((await post(`${chips}/buybacks`, player.token, cashOut)).status, 409);
    assert.equal((await post(`${chips}/funding/price`, owner.token, { cents: 5 })).status, 409);
    assert.equal((await post(`${chips}/session-credit`, owner.token, { fundingRequestId: 'x', feeCents: 5 })).status, 409);
    const tier = { slug: 'gold', name: 'Gold', priceCents: 2500 };
    assert.equal((await post('/api/organizers/me/tiers', owner.token, { ...tier, includedClubChips: 100 })).status, 409);
    const saved = await post('/api/organizers/me/tiers', owner.token, tier);
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const mine = (await srv.get(`${chips}/me`, { token: player.token })).data;
    assert.equal(mine.player_sales, false);
    assert.equal(mine.balances.find((row) => row.organizer_id === owner.user.id).balance, 500);
  } finally { await srv.stop(); }
});
