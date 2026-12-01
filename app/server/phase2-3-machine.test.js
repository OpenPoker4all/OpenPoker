// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ensureMarketplaceSchema } from './marketplace.js';
import { createMarketplaceCommerce } from './marketplace-commerce.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createMarketplaceAutomation, usdCentsToStableUnits } from './marketplace-automation.js';
import { getSlotPlugin, listSlotPlugins, spinSlotPlugin, validateSlotPluginManifest, verifySlotPluginRtp } from './slot-plugin-sdk.js';
import { createWorldBridge, normalizeWorldOrigin } from './world-bridge.js';
import { createClubSubscriptions } from './club-subscriptions.js';

function fixture(start = '2026-12-01T10:00:00Z') {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, login TEXT NOT NULL DEFAULT 'member', nick TEXT NOT NULL DEFAULT 'Member', avatar TEXT DEFAULT '', country TEXT DEFAULT '', banned INTEGER DEFAULT 0, deleted_at TEXT, is_admin INTEGER DEFAULT 0);
    CREATE TABLE audit_log(actor TEXT, action TEXT, detail TEXT);
    CREATE TABLE tables(id TEXT PRIMARY KEY, owner_id INTEGER, private INTEGER DEFAULT 1, play_money INTEGER DEFAULT 0, chip_economy INTEGER DEFAULT 1);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY, owner_id INTEGER, private INTEGER DEFAULT 1, play_money INTEGER DEFAULT 0, status TEXT DEFAULT 'registering', start_at TEXT, entrants INTEGER DEFAULT 0);
    CREATE TABLE hands(id INTEGER PRIMARY KEY, table_id TEXT, created_at TEXT);
    CREATE TABLE organizer_chip_journals(id INTEGER PRIMARY KEY, organizer_id INTEGER, kind TEXT, amount INTEGER, created_at TEXT);
    INSERT INTO users(id, login, nick, is_admin) VALUES (1,'admin','Admin',1),(2,'organizer','ClubHost',0),(3,'creator','SlotBuilder',0),(4,'player1','PlayerOne',0);
  `);
  let time = Date.parse(start);
  return { db, now: () => time, advance: (ms) => { time += ms; } };
}

function signWebhook(bodyObj, secret, nowMs) {
  const rawBody = JSON.stringify(bodyObj);
  const timestamp = String(Math.floor(nowMs / 1000));
  const signature = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return { rawBody, timestamp, signature };
}

test('automated NervixPay checkout + signed webhooks settle orders, auto-pause at 0 credits, and auto-resume on top-up', async () => {
  const f = fixture();
  ensureMarketplaceSchema(f.db);
  const commerce = createMarketplaceCommerce({ db: f.db, now: f.now });
  const billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  const secret = 'test-webhook-secret-32-bytes-long!';

  // Configure $10/month offer (20% royalty = 200 cents) and fund Creator with exactly 200 cents
  f.db.prepare("UPDATE marketplace_products SET status='available', pricing='monthly', price_cents=1000, currency='USD' WHERE id='cash-games-manager'").run();
  const pub = commerce.registerPublisher({ ownerUserId: 3, displayName: 'CreatorLab', kind: 'company', nervixpayMerchantId: 'merch_creator_1' });
  commerce.reviewPublisher({ publisherId: pub.id, status: 'approved', actor: 'admin', reason: 'Verified' });
  commerce.bindOffer({ productId: 'cash-games-manager', publisherId: pub.id, actor: 'admin' });
  commerce.creditPublisher({ publisherId: pub.id, amountCents: 200, reference: 'seed-royalty', actor: 'admin' });

  const linkUuid = '11111111-1111-4111-8111-111111111111';
  const automation = createMarketplaceAutomation({
    db: f.db,
    commerce,
    billing,
    webhookSecret: () => secret,
    autoCheckoutEnabled: () => true,
    resolvePublisherConnection: (uid) => uid === 3 ? { merchantId: 'merch_creator_1', token: 'bearer-secret' } : null,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ paymentLink: { id: linkUuid } }) }),
    now: f.now,
  });

  // 1. Organizer initiates automated direct-to-creator NervixPay checkout
  const checkout = await automation.createOrderCheckout({ buyerUserId: 2, productId: 'cash-games-manager', idempotencyKey: 'auto-buy-1', network: 'polygon', token: 'USDC' });
  assert.equal(checkout.replayed, false);
  assert.equal(checkout.binding.provider_order_id, linkUuid);
  assert.equal(checkout.binding.amount_base_units, usdCentsToStableUnits(1000, 6));
  assert.ok(checkout.checkoutUrl.startsWith(`https://nervixpay.live/l/${linkUuid}`));

  // 2. Tampered webhook signature is rejected
  const bad = signWebhook({ type: 'marketplace.order.paid' }, 'wrong-secret', f.now());
  assert.throws(() => automation.handleSignedWebhook(bad), (e) => e.status === 401 && e.code === 'webhook_unauthorized');

  // 3. Valid signed webhook settles order -> Organizer gets access -> Creator credits hit 0 -> offer auto-pauses
  const settleEnv = signWebhook({
    type: 'marketplace.order.paid',
    providerOrderId: linkUuid,
    paymentId: 'np-pay-auto-1',
    merchantId: 'merch_creator_1',
    network: 'polygon',
    token: 'USDC',
    amountBaseUnits: usdCentsToStableUnits(1000, 6),
    paidAt: new Date(f.now() + 1000).toISOString(),
  }, secret, f.now() + 2000);
  const settled = automation.handleSignedWebhook(settleEnv);
  assert.equal(settled.ok, true);
  assert.equal(settled.settled, true);
  assert.equal(commerce.hasPaidAccess(2, 'cash-games-manager', f.now() + 5000), true);
  assert.equal(settled.publisher_offers[0].availability_state, 'paused_low_credits');

  // 4. Signed creator top-up webhook credits 500c -> offer auto-resumes to active immediately!
  const creatorTopup = signWebhook({ type: 'credits.creator.topup', publisherId: pub.id, amountCents: 500, paymentId: 'np-topup-c1' }, secret, f.now() + 3000);
  const resumed = automation.handleSignedWebhook(creatorTopup);
  assert.equal(resumed.balance.available_cents, 500);
  assert.equal(resumed.publisher_offers[0].availability_state, 'active');

  // 5. Signed organizer top-up webhook credits 2500c idempotently!
  const orgTopup = signWebhook({ type: 'credits.organizer.topup', userId: 2, amountCents: 2500, paymentId: 'np-topup-o1' }, secret, f.now() + 4000);
  const orgRes1 = automation.handleSignedWebhook(orgTopup);
  const orgRes2 = automation.handleSignedWebhook(orgTopup);
  assert.equal(orgRes1.account.balance_cents, 2500);
  assert.equal(orgRes2.account.balance_cents, 2500);
});

test('Tier-2 Slot Plugin SDK verifies Emerald Orbit RTP bounds over 100,000 spins and enforces chip conservation', () => {
  const plugins = listSlotPlugins();
  assert.ok(plugins.some((p) => p.id === 'emerald-orbit-slots' && p.creator === 'DansiDanutz'));
  const emerald = getSlotPlugin('emerald-orbit-slots');
  const audit = verifySlotPluginRtp(emerald, { spins: 100_000, seed: 20261201, bet: 100 });
  assert.equal(audit.spins, 100_000);
  assert.equal(audit.withinBounds, true, `Expected Emerald Orbit RTP ${audit.rtpPercent}% within ${JSON.stringify(audit.rtpBounds)}`);
  assert.ok(audit.hitRatePercent > 5 && audit.hitRatePercent < 60);

  const single = spinSlotPlugin(emerald, { bet: 50 });
  assert.equal(single.stops.length, 5);
  assert.equal(single.net, single.payout - single.bet);
  assert.throws(() => validateSlotPluginManifest({ id: 'bad-slot', name: 'Bad Slot', creator: 'Dev', reels: [['A']], paytable: {}, minBet: 1, maxBet: 10 }), /3 to 5 reels/);
});

test('Nervix World 3D salon bridge creates idempotent HTTPS claims for bld_dangg without touching balances', () => {
  const f = fixture();
  assert.equal(normalizeWorldOrigin('http://insecure.example'), null);
  assert.equal(normalizeWorldOrigin('https://world.nervix.live/'), 'https://world.nervix.live');
  const bridge = createWorldBridge({ db: f.db, worldOrigin: () => 'https://world.nervix.live', now: f.now });

  assert.equal(bridge.status(4).enabled, true);
  assert.equal(bridge.status(4).door, 'bld_dangg');

  const first = bridge.createClaim({ userId: 4, kind: 'freeroll_finish', sourceId: 'launch-freeroll' });
  const replay = bridge.createClaim({ userId: 4, kind: 'freeroll_finish', sourceId: 'launch-freeroll' });
  assert.equal(first.replayed, false);
  assert.equal(replay.replayed, true);
  assert.equal(first.claimId, replay.claimId);
  assert.equal(first.url, `https://world.nervix.live/?from=openplayers&door=bld_dangg&claim=${first.claimId}`);

  const viewed = bridge.markViewed({ userId: 4, claimId: first.claimId });
  assert.ok(viewed.claimed_at);
  assert.throws(() => bridge.createClaim({ userId: 4, kind: 'freeroll_finish', sourceId: '' }), /sourceId is required/);
});

test('Tiered Club Subscription Passes unlock club membership + Nervix World salon with idempotent extensions', () => {
  const f = fixture();
  const billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  const clubs = createOrganizerClubs({ db: f.db, now: f.now });
  const subs = createClubSubscriptions({ db: f.db, clubs, now: f.now });

  billing.credit({ userId: 2, amountCents: 900, reference: 'sub-org', actor: 1 });
  billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'org-sub-1' });
  clubs.updateProfile({ ownerId: 2, actorId: 2, name: 'VIP Club', description: 'OpenPlayers + Nervix World club', entryFeeCents: 0 });

  const bronze = subs.upsertTier({ organizerId: 2, actorId: 2, slug: 'bronze', name: 'Bronze Pass', description: 'Monthly club + salon access', period: 'monthly', priceCents: 1500, includedClubChips: 10000, includesWorldSalon: true });
  const vip = subs.upsertTier({ organizerId: 2, actorId: 2, slug: 'vip', name: 'VIP Pass', description: 'High-roller club + Nervix World VIP salon', period: 'monthly', priceCents: 5000, includedClubChips: 50000, includesWorldSalon: true });
  assert.equal(subs.listTiers(2).length, 2);
  assert.equal(bronze.price_cents, 1500);
  assert.equal(vip.includes_world_salon, true);

  // Activating subscription unlocks club access & records active pass idempotently
  const act1 = subs.activateSubscription({ tierId: vip.id, userId: 4, paymentReference: 'np-sub-pay-1' });
  const act2 = subs.activateSubscription({ tierId: vip.id, userId: 4, paymentReference: 'np-sub-pay-1' });
  assert.equal(act1.replayed, false);
  assert.equal(act2.replayed, true);
  assert.equal(clubs.canEnter(2, 4), true);
  assert.equal(subs.activeSubscription(2, 4).tier_slug, 'vip');
});
