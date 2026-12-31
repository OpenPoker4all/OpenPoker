// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';

const BILLING = '/api/marketplace/billing';
const future = (hours) => new Date(Date.now() + hours * 3600000).toISOString();

async function register(srv, login) {
  const response = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'organizer-billing-test-password' } });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

async function postOk(srv, route, token, body) {
  const response = await srv.post(route, { token, body });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  return response.data;
}

test('enforced organizer billing covers funding, memberships, setup, sessions, replay and rescheduling', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'off' } });
  try {
    const admin = await srv.login('admin', 'admin123');
    const owner = await register(srv, 'billing_owner');
    const stranger = await register(srv, 'billing_stranger');

    const config = await srv.get(BILLING);
    assert.equal(config.status, 200);
    assert.equal(config.data.mode, 'enforce');
    assert.equal(config.data.tariffs.membership, 900);
    assert.equal(config.data.checkout_enabled, false);
    assert.deepEqual(config.data.manual_funding, { enabled: false, links: [] });
    await postOk(srv, '/api/admin/tables', admin, { name: 'Platform table without a subscription', game: 'holdem' });
    assert.equal((await srv.post('/api/tables/host', { token: admin, body: { game: 'holdem', idempotencyKey: 'admin-private-unpaid' } })).status, 402, 'admin authority never buys private hosting');

    assert.equal((await srv.post('/api/admin/marketplace/billing/credits', {
      token: owner.token, body: { userId: owner.user.id, amountCents: 10000, reference: 'provider-owner-denied' },
    })).status, 403);
    const funded = await postOk(srv, '/api/admin/marketplace/billing/credits', admin,
      { userId: owner.user.id, amountCents: 10000, reference: 'provider-receipt-owner-1' });
    assert.equal(funded.balance_cents, 10000);

    await postOk(srv, `${BILLING}/subscribe`, owner.token, { role: 'organizer', idempotencyKey: 'membership-organizer-1' });
    let mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, 9100);
    assert.equal(mine.memberships.organizer.active, true);
    assert.equal(mine.memberships.contributor.active, false);
    assert.equal(mine.casino.ownerId, owner.user.id);
    assert.equal(mine.casino.url, `https://billing-owner.openplayers.live`);
    assert.equal(mine.casino.previewPath, '/c/billing-owner');
    assert.equal(mine.casino.marketplacePath, '/marketplace');
    const provisionedDb = await import('node:sqlite').then(({ DatabaseSync }) => new DatabaseSync(`${srv.dataDir}/ggpoker.db`));
    assert.equal(provisionedDb.prepare('SELECT owner_id FROM organizer_club_profiles WHERE owner_id=?').get(owner.user.id).owner_id, owner.user.id);
    assert.equal(provisionedDb.prepare("SELECT entry_fee_cents FROM organizer_club_profiles WHERE owner_id=?").get(owner.user.id).entry_fee_cents, 0);
    assert.equal(provisionedDb.prepare('SELECT slug FROM organizer_club_slugs WHERE owner_id=?').get(owner.user.id).slug, 'billing-owner');
    provisionedDb.close();
    const productId = 'squeeze-3d';
    const visibility = '/api/organizers/me/public-plugin';
    const library = async (id = productId) => {
      const result = await srv.get(`/api/organizers/${owner.user.id}/library`, { token: owner.token });
      assert.equal(result.status, 200);
      return result.data.plugins.find(plugin => plugin.id === id);
    };
    const manager = 'cash-games-manager';
    const isListed = async () => (await srv.get('/api/tenant?slug=billing-owner')).data.casino.plugins.some(p => p.id === manager);
    assert.equal(await isListed(), true);
    assert.equal((await library(manager)).visible, true);
    const hide = {productId: manager, visible: false};
    assert.equal((await srv.post(visibility, {token: stranger.token, body: hide})).status, 403);
    assert.equal((await srv.post(visibility, {token: owner.token, body: {...hide, visible: 'false'}})).status, 400);
    await postOk(srv, visibility, owner.token, hide);
    assert.equal(await isListed(), false);
    assert.equal((await library(manager)).visible, false);
    const access = (await srv.get('/api/marketplace/management/me', {token: owner.token})).data.access;
    assert.equal(access.find(entry => entry.product_id === manager).can_manage, true);
    await postOk(srv, visibility, owner.token, {...hide, visible: true});
    assert.equal(await isListed(), true);
    assert.equal(await library(), undefined);
    assert.equal((await srv.post(visibility, {token: owner.token, body: {productId,visible:true}})).status,403);
    await postOk(srv, '/api/admin/marketplace/entitlements', admin,
      { product_id: productId, user_id: owner.user.id, expires_at: future(24) });
    assert.equal((await library()).visible, false);
    const publicSite = async () => {
      const casino = (await srv.get('/api/tenant?slug=billing-owner')).data.casino;
      return {...casino, plugins: casino.plugins.filter(plugin => plugin.id === productId)};
    };
    assert.deepEqual((await publicSite()).plugins, []);
    assert.equal((await srv.post(visibility, {token: stranger.token, body: {productId,visible:true}})).status,403);
    await postOk(srv, visibility, owner.token, {productId,visible:true});
    assert.equal((await library()).visible, true);
    const listed = (await publicSite()).plugins;
    assert.deepEqual(listed.map(p => p.id), [productId]);
    assert.ok(!('accessKey' in listed[0]));
    await postOk(srv, visibility, owner.token, {productId,visible:false});
    assert.equal((await library()).visible, false);
    assert.deepEqual((await publicSite()).plugins, []);

    const contributor = await postOk(srv, `${BILLING}/subscribe`, owner.token, { role: 'contributor', idempotencyKey: 'membership-contributor-1' });
    assert.equal(contributor.role, 'contributor');
    mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, 8200);
    assert.equal(mine.memberships.organizer.active, true);
    assert.equal(mine.memberships.contributor.active, true);
    assert.notEqual(mine.memberships.organizer, mine.memberships.contributor);

    const cashBody = { name: 'Metered cash', game: 'holdem', seats: 6, sb: 100, bb: 200, min_buyin: 4000, max_buyin: 20000, idempotencyKey: 'cash-setup-1' };
    const cash = await postOk(srv, '/api/tables/host', owner.token, cashBody);
    const cashReplay = await postOk(srv, '/api/tables/host', owner.token, cashBody);
    assert.equal(cashReplay.id, cash.id);
    mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, 7200, 'cash setup is charged exactly once across retry');
    assert.equal(mine.tables.filter((table) => table.id === cash.id).length, 1);

    const beforeInvalid = mine.balance_cents;
    const invalidSpin = await srv.post('/api/tables/host', { token: owner.token, body: {
      name: 'Invalid Spin', game: 'spingold', stake: 1234, start_at: future(3), idempotencyKey: 'invalid-spin-1',
    } });
    assert.equal(invalidSpin.status, 400);
    mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, beforeInvalid, 'invalid creation does not retain a setup debit');
    assert.equal(mine.tables.some((table) => table.name === 'Invalid Spin'), false);

    const foreignStart = await srv.post(`${BILLING}/cash/${encodeURIComponent(cash.id)}/start`, {
      token: stranger.token, body: { idempotencyKey: 'foreign-start-1' },
    });
    assert.equal(foreignStart.status, 404);
    const started = await postOk(srv, `${BILLING}/cash/${encodeURIComponent(cash.id)}/start`, owner.token, { idempotencyKey: 'cash-start-1' });
    assert.equal(Boolean(started.active), true);
    mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, 6700);
    const stopped = await postOk(srv, `${BILLING}/cash/${encodeURIComponent(cash.id)}/stop`, owner.token, {});
    assert.equal(Boolean(stopped.active), false);

    const spinStart = future(4);
    const spin = await postOk(srv, '/api/tables/host', owner.token, {
      name: 'Scheduled Spin', game: 'spingold', stake: 5000, start_at: spinStart, idempotencyKey: 'spin-setup-1',
    });
    mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, 6400);
    assert.equal(mine.tables.find((table) => table.id === spin.id).schedule.start_at, spinStart);

    const unchanged = await postOk(srv, `${BILLING}/spin/${encodeURIComponent(spin.id)}/reschedule`, owner.token,
      { startAt: spinStart, idempotencyKey: 'spin-noop-1' });
    assert.equal(unchanged.unchanged, true);
    assert.equal((await srv.get(`${BILLING}/me`, { token: owner.token })).data.balance_cents, 6400, 'unchanged schedule is free');
    const spinMoved = future(5);
    await postOk(srv, `${BILLING}/spin/${encodeURIComponent(spin.id)}/reschedule`, owner.token,
      { startAt: spinMoved, idempotencyKey: 'spin-move-1' });
    mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, 6300);
    assert.equal(mine.tables.find((table) => table.id === spin.id).schedule.start_at, spinMoved);

    const tournamentStart = future(6);
    const tournament = await postOk(srv, '/api/tournaments/host', owner.token, {
      name: 'Metered tournament', format: 'NLH', start_at: tournamentStart, idempotencyKey: 'tournament-setup-1',
    });
    mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, 5800);
    const tournamentMoved = future(7);
    await postOk(srv, `${BILLING}/tournament/${encodeURIComponent(tournament.id)}/reschedule`, owner.token,
      { startAt: tournamentMoved, idempotencyKey: 'tournament-move-1' });
    mine = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(mine.balance_cents, 5700);
    assert.equal(mine.tournaments.find((entry) => entry.id === tournament.id).start_at, tournamentMoved);
    assert.equal(mine.ledger.filter((entry) => entry.kind === 'setup').length, 3);
    assert.equal(mine.ledger.filter((entry) => entry.kind === 'membership').length, 2);
    assert.equal(mine.ledger.filter((entry) => entry.kind === 'reschedule').length, 2);
  } finally { await srv.stop(); }
});

test('a guest who asks for the free week is refused with a code the app can act on', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'off' } });
  try {
    const guest = (await srv.post('/api/auth/guest', { body: {} })).data;
    const refused = await srv.post(`${BILLING}/free-week`, { token: guest.token, body: {} });
    assert.equal(refused.status, 403, JSON.stringify(refused.data));
    assert.equal(refused.data.code, 'guest_account');
    assert.match(refused.data.error, /Create a free account/);
  } finally { await srv.stop(); }
});

test('a request confirmed as free is refused with a code instead of being charged, then goes through once the fee is confirmed', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'off' } });
  try {
    const admin = await srv.login('admin', 'admin123');
    const owner = await register(srv, 'free_only_owner');
    const tariffs = (await srv.get(BILLING)).data.tariffs;
    await postOk(srv, '/api/admin/marketplace/billing/credits', admin, { userId: owner.user.id, amountCents: 10000, reference: 'provider-receipt-free-only' });
    await postOk(srv, `${BILLING}/subscribe`, owner.token, { role: 'organizer', idempotencyKey: 'membership-free-only' });
    const mine = async () => (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    const paid = (await mine()).balance_cents;
    const refusedWithCode = async (route, body) => {
      const refused = await srv.post(route, { token: owner.token, body: { ...body, freeWeekOnly: true } });
      assert.equal(refused.status, 409, `${route} ${JSON.stringify(refused.data)}`);
      assert.equal(refused.data.code, 'free_week_ended', route);
    };

    const table = { name: 'Confirmed free', game: 'holdem', seats: 6, sb: 100, bb: 200, min_buyin: 4000, max_buyin: 20000, idempotencyKey: 'free-only-setup' };
    await refusedWithCode('/api/tables/host', table);
    assert.equal((await mine()).balance_cents, paid, 'the refused setup is not charged');
    assert.equal((await mine()).tables.length, 0, 'and creates no table');
    const cash = await postOk(srv, '/api/tables/host', owner.token, table);
    assert.equal((await mine()).balance_cents, paid - tariffs.cash_setup, 'the same key is charged once the fee is confirmed');
    assert.equal((await postOk(srv, '/api/tables/host', owner.token, { ...table, freeWeekOnly: true })).id, cash.id, 'a retry of the finished setup replays it');

    const cashRoute = `${BILLING}/cash/${encodeURIComponent(cash.id)}`;
    await refusedWithCode(`${cashRoute}/start`, { idempotencyKey: 'free-only-start' });
    await refusedWithCode(`${cashRoute}/edit`, { name: 'Renamed free', idempotencyKey: 'free-only-edit' });
    const spin = await postOk(srv, '/api/tables/host', owner.token, { name: 'Free-only Spin', game: 'spingold', stake: 5000, start_at: future(4), idempotencyKey: 'free-only-spin' });
    const afterSetups = (await mine()).balance_cents;
    await refusedWithCode(`${BILLING}/spin/${encodeURIComponent(spin.id)}/reschedule`, { startAt: future(5), idempotencyKey: 'free-only-move' });
    assert.equal((await mine()).balance_cents, afterSetups, 'no refused action is charged');
    assert.equal((await mine()).tables.find((entry) => entry.id === cash.id).name, 'Confirmed free', 'the refused edit changed nothing');
    await postOk(srv, `${cashRoute}/start`, owner.token, { idempotencyKey: 'free-only-start' });
    assert.ok((await mine()).balance_cents < afterSetups, 'the start is charged once its fee is confirmed');
  } finally { await srv.stop(); }
});

test('manual NervixPay funding links require both explicit opt-in and enforced billing', async () => {
  const unconfigured = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'on', GGPOKER_FUNDING_LINK_1000: '' } });
  try { assert.deepEqual((await unconfigured.get(BILLING)).data.manual_funding, { enabled: false, links: [] }); }
  finally { await unconfigured.stop(); }
  const enabled = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'on', GGPOKER_FUNDING_LINK_1000: '00000000-0000-4000-8000-000000000010', GGPOKER_FUNDING_LINK_5000: '00000000-0000-4000-8000-000000000050', GGPOKER_FUNDING_MERCHANT: 'Fixture merchant', GGPOKER_FUNDING_ACCOUNT: 'Fixture account' } });
  try {
    const config = await enabled.get(BILLING);
    assert.equal(config.status, 200);
    assert.equal(config.data.checkout_enabled, false, 'automated checkout remains disabled');
    assert.equal(config.data.manual_funding.enabled, true);
    assert.deepEqual(config.data.manual_funding.links, [
      { amount_cents: 1000, url: 'https://nervixpay.live/l/00000000-0000-4000-8000-000000000010' },
      { amount_cents: 5000, url: 'https://nervixpay.live/l/00000000-0000-4000-8000-000000000050' },
    ], 'an amount without its own link ($25 here) is not offered');
    assert.deepEqual(config.data.manual_funding.assets, ['USDC on Polygon']);
  } finally { await enabled.stop(); }

  const billingOff = await startServer({ env: { GGPOKER_USAGE_BILLING: 'off', GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'on', GGPOKER_FUNDING_LINK_1000: '00000000-0000-4000-8000-000000000010', GGPOKER_FUNDING_LINK_5000: '00000000-0000-4000-8000-000000000050', GGPOKER_FUNDING_MERCHANT: 'Fixture merchant', GGPOKER_FUNDING_ACCOUNT: 'Fixture account' } });
  try {
    const config = await billingOff.get(BILLING);
    assert.deepEqual(config.data.manual_funding, { enabled: false, links: [] });
  } finally { await billingOff.stop(); }
});

test('production admin network guard also protects organizer credit funding', async () => {
  const srv = await startServer({ env: {
    NODE_ENV: 'production', GGPOKER_TRUST_PROXY: '1', GGPOKER_ADMIN_ALLOW: '',
    GGPOKER_ADMIN_PASSWORD: 'test-only-organizer-billing-admin-password', GGPOKER_USAGE_BILLING: 'enforce',
  } });
  try {
    const denied = await srv.post('/api/admin/marketplace/billing/credits', {
      headers: { 'x-forwarded-for': '203.0.113.5' }, body: { userId: 1, amountCents: 100, reference: 'public-denied' },
    });
    assert.equal(denied.status, 403);
    assert.match(String(denied.data?.error), /restricted/i);
    assert.equal((await srv.get('/api/admin/marketplace/billing/refunds', { headers: { 'x-forwarded-for': '203.0.113.5' } })).status, 403);
  } finally { await srv.stop(); }
});

test('only private finance admins can reserve, cancel or record externally paid service-credit refunds', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce' } });
  const refunds = '/api/admin/marketplace/billing/refunds';
  try {
    const admin = await srv.login('admin', 'admin123');
    const owner = await register(srv, 'refund_owner');
    const body = { userId: owner.user.id, originalReference: 'refund-route-receipt', amountCents: 1000, requestId: 'refund-route-1', reason: 'Verified unused credit refund request' };
    await postOk(srv, '/api/admin/marketplace/billing/credits', admin, { userId: owner.user.id, amountCents: 1000, reference: body.originalReference });
    assert.equal((await srv.get(refunds, { token: owner.token })).status, 403);
    assert.equal((await srv.post(refunds, { token: owner.token, body })).status, 403);
    assert.equal((await srv.post(refunds, { token: admin, body: { ...body, actor: owner.user.id } })).status, 400);
    assert.equal((await postOk(srv, refunds, admin, body)).status, 'reserved');
    assert.equal((await srv.get(`${BILLING}/me`, { token: owner.token })).data.balance_cents, 0);
    assert.equal((await srv.get(refunds, { token: admin })).data.refunds[0].request_id, body.requestId);
    assert.equal((await srv.post(`${refunds}/${body.requestId}/cancel`, { token: owner.token, body: { reason: 'Not authorized' } })).status, 403);
    assert.equal((await postOk(srv, `${refunds}/${body.requestId}/cancel`, admin, { reason: 'Verified no external payment was sent' })).status, 'cancelled');
    assert.equal((await srv.get(`${BILLING}/me`, { token: owner.token })).data.balance_cents, 1000);
    await postOk(srv, refunds, admin, { ...body, requestId: 'refund-route-2' });
    assert.equal((await postOk(srv, `${refunds}/refund-route-2/paid`, admin, { externalReference: 'verified-external-refund-1' })).status, 'paid');
    assert.equal((await postOk(srv, `${refunds}/refund-route-2/paid`, admin, { externalReference: 'verified-external-refund-1' })).status, 'paid');
    assert.equal((await srv.get(`${BILLING}/me`, { token: owner.token })).data.balance_cents, 0);
  } finally { await srv.stop(); }
});

test('Admin campaign, both paid roles, wallet claims and campaign stop stay account scoped', async () => {
  const srv = await startServer({env:{GGPOKER_USAGE_BILLING:'enforce'}});
  try {
    const admin = await srv.login('admin','admin123');
    const member = await register(srv,'welcome_member');
    const token = member.token;
    const campaign = '/api/admin/marketplace/billing/promotions';
    const code = 'A1'.repeat(16);
    const body = {code,amountCents:250,audience:'both',limit:2,expiresAt:future(24)};
    assert.equal((await srv.post(campaign,{token,body})).status,403);
    assert.equal((await srv.get(campaign,{token})).status,403);
    await postOk(srv,campaign,admin,body);
    await postOk(srv,'/api/admin/marketplace/billing/credits',admin,{userId:member.user.id,amountCents:1800,reference:'test-subscriptions'});
    for (const role of ['organizer','contributor']) {
      await postOk(srv,BILLING+'/subscribe',token,{role,idempotencyKey:'welcome-'+role});
      const gifts = (await srv.get(BILLING+'/welcome',{token})).data.coupons;
      assert.equal(gifts.length,1);
      assert.equal(gifts[0].role,role);
      assert.equal((await postOk(srv,BILLING+'/welcome',token,{role})).amountCents,300);
    }
    await postOk(srv,BILLING+'/promotions/claim',token,{code});
    assert.equal((await srv.get(BILLING+'/wallet',{token})).data.balance_cents,850);
    assert.equal((await srv.get(campaign,{token:admin})).data.promotions[0].claimed,1);
    await postOk(srv,campaign+'/stop',admin,{code});
    assert.equal((await srv.post(BILLING+'/promotions/claim',{token,body:{code}})).status,409);
  } finally { await srv.stop(); }
});

test('hosted managers come with the membership, so they cannot be listed for a separate sale', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce' } });
  try {
    const admin = await srv.login('admin', 'admin123');
    const creator = await register(srv, 'included_creator');
    await postOk(srv, '/api/admin/marketplace/billing/credits', admin, { userId: creator.user.id, amountCents: 900, reference: 'included-creator' });
    await postOk(srv, `${BILLING}/subscribe`, creator.token, { role: 'contributor', idempotencyKey: 'included-membership' });
    const commerce = '/api/admin/marketplace/commerce';
    const { publisher } = await postOk(srv, `${commerce}/publishers`, admin, { ownerUserId: creator.user.id, displayName: 'Lab', kind: 'company', nervixpayMerchantId: 'fixture' });
    await postOk(srv, `${commerce}/publishers/${publisher.id}/review`, admin, { status: 'approved', reason: 'Checked for this test' });
    for (const productId of ['cash-games-manager', 'tournaments-manager', 'spin-and-go-manager']) {
      const listed = await srv.post(`${commerce}/offers`, { token: admin, body: { productId, publisherId: publisher.id } });
      assert.equal(listed.status, 409);
      assert.equal(listed.data.code, 'offer_unavailable');
    }
  } finally { await srv.stop(); }
});
