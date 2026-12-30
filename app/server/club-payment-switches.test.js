// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';
import { DIAMOND_TERMS } from './diamond-plugin.js';
import { diamondSwitch, paidClubEntrySwitch } from './club-payment-switches.js';
import { createOrganizerClubs } from './organizer-clubs.js';

test('paid club entry and Diamonds are off unless the operator turns them on', () => {
  for (const [read, name] of [[paidClubEntrySwitch, 'GGPOKER_PAID_CLUB_ENTRY'], [diamondSwitch, 'GGPOKER_DIAMONDS']]) {
    assert.equal(read({}), false);
    assert.equal(read({ [name]: 'off' }), false);
    assert.equal(read({ [name]: 'on' }), true);
    assert.throws(() => read({ [name]: 'yes' }), /must be off or on/);
  }
});

test('switched off: clubs are free, a checkout opened before still settles, and Diamonds only wind down', async () => {
  const link = '11111111-1111-4111-8111-111111111111', paymentId = '22222222-2222-4222-8222-222222222222';
  // Stands in for NervixPay: one live link and one paid payment for the newest order.
  const mock = `import { DatabaseSync } from 'node:sqlite'; globalThis.fetch = async (url) => {
    if (url.endsWith('/verify')) return Response.json({ merchant: { id: 'fixture', blocked: false }, credential: { mode: 'live', scopes: ['integrations:verify','payment_links:read','payment_links:write','payments:read'] } });
    if (url.includes('/payment-links?id=')) return Response.json({ items: [{ id: '${link}', mode: 'live', active: true, linkType: 'embed', prices: [{ network: 'bnb', currencyToken: 'USDT', amount: '1.00', pricingMode: 'fixed' }] }] });
    if (!url.endsWith('/payments/${paymentId}')) throw Error('Unexpected URL ' + url);
    const db = new DatabaseSync(process.env.GGPOKER_DATA + '/ggpoker.db'); const { reference } = db.prepare('SELECT reference FROM club_entry_orders').get(); db.close();
    return Response.json({ payment: { id: '${paymentId}', paymentLinkId: '${link}', customerReference: reference, status: 'paid', test: false, network: 'bnb', currencyToken: 'USDT', amountBaseUnits: '1000100000000000000', amountReceivedBaseUnits: '1000100000000000000', transactionId: 'fixture-tx', paidAt: new Date().toISOString(), recipientWallet: 'fixture-wallet' } });
  }`;
  const env = { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', NODE_OPTIONS: '--import=data:text/javascript;base64,' + Buffer.from(mock).toString('base64'),
    NERVIXPAY_CLUB_MERCHANT_ID: 'fixture', NERVIXPAY_CLUB_TOKEN: 'fixture', DANGG_CLUB_ENTRY_PUBLISHER_ID: 'creator', DANGG_FREE_CLUB_USDT_LINK: link, DANGG_VERIFIED_CLUB_LINKS: JSON.stringify({ 500: link }) };
  let s = await startServer({ env: { ...env, GGPOKER_PAID_CLUB_ENTRY: 'on', GGPOKER_DIAMONDS: 'on' } });
  const dataDir = s.dataDir;
  let db = new DatabaseSync(dataDir + '/ggpoker.db');
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    const signUp = async (login) => (await s.post('/api/auth/register', { body: { login, password: 'club-switch-1' } })).data;
    const payer = await signUp('payer_one'), joiner = await signUp('joiner_two'), owner = await signUp('owner_three');
    const club = owner.user.id;
    db.prepare("INSERT OR REPLACE INTO organizer_billing_memberships VALUES(?,'organizer',1,'2099-01-01')").run(club);
    db.prepare("INSERT OR REPLACE INTO organizer_club_profiles VALUES(?,'Switch club','',0,'','')").run(club);
    db.prepare("INSERT INTO marketplace_publishers(id,owner_user_id,display_name,kind,nervixpay_merchant_id,status,created_at,updated_at) VALUES('creator',1,'Creator','individual','fixture','approved','','')").run();
    const entry = await s.post(`/api/organizers/${club}/entry`, { token: payer.token, body: { membership: 'verified' } });
    assert.equal(entry.status, 200, JSON.stringify(entry.data));
    assert.equal((await s.post('/api/marketplace/diamonds/plugin', { token: owner.token, body: { version: DIAMOND_TERMS.version } })).status, 200);
    assert.equal((await s.post('/api/marketplace/diamonds/offers', { token: owner.token, body: { priceCashChips: 20_000 } })).status, 200);
    db.prepare("INSERT OR REPLACE INTO organizer_club_members VALUES(?,?,'approved','','2026-01-01','2026-01-01')").run(club, joiner.user.id);
    const ask = (key) => s.post('/api/marketplace/diamonds/requests', { token: joiner.token, body: { organizerId: club, quantity: 1, priceCashChips: 20_000, key } });
    const [first, second] = [(await ask('diamond-one')).data.id, (await ask('diamond-two')).data.id];
    assert.ok(first && second);
    db.prepare('DELETE FROM organizer_club_members WHERE user_id=?').run(joiner.user.id);
    db.prepare('UPDATE organizer_club_profiles SET entry_fee_cents=500 WHERE owner_id=?').run(club);
    db.close(); await s.stop();

    s = await startServer({ dataDir, env });
    db = new DatabaseSync(dataDir + '/ggpoker.db'); db.exec('PRAGMA busy_timeout = 5000');
    const profile = (await s.get(`/api/organizers/${club}`, { token: joiner.token })).data;
    assert.deepEqual([profile.entryFeeCents, profile.paidEntryEnabled, profile.verifiedMembershipAvailable, profile.paidEntryAvailable, profile.freeWeekOffered], [0, false, false, false, false]);
    assert.equal((await s.get(`/api/tenant?slug=${profile.slug}`)).data.casino.entryFeeCents, 0, 'the club page shows it as free too');
    for (const body of [{}, { membership: 'verified' }, { membership: 'verified', checkoutCents: 400 }]) {
      const refused = await s.post(`/api/organizers/${club}/entry`, { token: joiner.token, body });
      assert.deepEqual([refused.status, refused.data.code ?? 'paid_club_entry_off'], [409, 'paid_club_entry_off']);
      assert.match(refused.data.error, /free to join/);
    }
    assert.equal(db.prepare('SELECT COUNT(*) n FROM club_entry_orders').get().n, 1, 'no new order');

    // Free joining, although the club has a saved fee.
    assert.equal((await s.post(`/api/organizers/${club}/knock`, { token: joiner.token, body: {} })).data.status, 'pending');
    const asked = (await s.get('/api/organizers/me/requests', { token: owner.token })).data.requests[0];
    assert.equal((await s.post(`/api/organizers/me/requests/${joiner.user.id}/respond`, { token: owner.token, body: { decision: 'approved', reviewedAt: asked.updatedAt } })).data.status, 'approved');

    // The owner's form shows $0. Saving it keeps the fee for later, and a new fee is refused.
    const save = (entryFeeCents) => s.post('/api/organizers/me/profile', { token: owner.token, body: { name: 'Renamed club', description: '', entryFeeCents } });
    assert.deepEqual((({ status, data }) => [status, data.name, data.entryFeeCents])(await save(0)), [200, 'Renamed club', 0]);
    assert.equal((await save(700)).status, 409);
    assert.equal(db.prepare('SELECT entry_fee_cents fee FROM organizer_club_profiles WHERE owner_id=?').get(club).fee, 500);

    // A payment for the checkout opened before the change still gives what was paid for, once.
    for (let i = 0; i < 2; i++) assert.equal((await s.post(`/api/club-entry/orders/${entry.data.order.id}/verify`, { token: payer.token, body: { paymentId } })).status, 200);
    assert.equal((await s.get(`/api/organizers/${club}`, { token: payer.token })).data.membershipStatus, 'approved');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM club_entry_payments').get().n, 1);

    // Diamonds: nothing new is asked for or issued, and open requests can be closed. No chips move.
    const chips = () => db.prepare('SELECT * FROM organizer_chip_accounts ORDER BY 1,2').all().map((row) => ({ ...row }));
    const before = chips();
    const act = (id, action, token) => s.post(`/api/marketplace/diamonds/requests/${id}/${action}`, { token, body: {} });
    assert.equal((await s.get('/api/marketplace/diamonds')).data.enabled, false);
    assert.equal((await s.post('/api/marketplace/diamonds/offers', { token: owner.token, body: { priceCashChips: 30_000 } })).status, 409);
    assert.equal((await ask('diamond-three')).status, 409);
    assert.equal((await act(first, 'approve', owner.token)).status, 409);
    assert.equal((await act(first, 'reject', owner.token)).data.state, 'rejected');
    assert.equal((await act(second, 'cancel', joiner.token)).data.state, 'cancelled');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM organizer_diamond_issuances').get().n, 0);
    assert.deepEqual(chips(), before);

    // Club Entry is no longer offered anywhere in the Marketplace.
    const market = await s.get('/api/marketplace');
    assert.ok(market.data.products.length && !market.data.products.some((product) => product.id === 'club-entry'));
    assert.equal((await s.post('/api/marketplace/requests', { token: joiner.token, body: { product_id: 'club-entry', message: '' } })).status, 404);
    assert.doesNotMatch(JSON.stringify((await s.get('/api/marketplace/ecosystem')).data.founding_creators), /club-entry/);

    // The fee comes back with the switch.
    db.exec('BEGIN'); const on = createOrganizerClubs({ db }); assert.equal(on.profile(club, 1).entryFeeCents, 500); db.exec('ROLLBACK');
  } finally { try { db.close(); } catch { /* closed above */ } await s.stop(); }
});
