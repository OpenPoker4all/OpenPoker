// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ensureMarketplaceSchema } from './marketplace.js';
import { createMarketplaceCommerce } from './marketplace-commerce.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { createTenantSubdomains } from './tenant-subdomains.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createMarketplaceAutomation, usdCentsToStableUnits } from './marketplace-automation.js';
import { unmatchedPayments } from './marketplace-unmatched-payments.js';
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

for (const settlement of ['webhook', 'receipt']) test(`creator checkout requires a funded offer, active memberships and verified ${settlement}`, async () => {
  const f = fixture();
  const {db} = f;
  ensureMarketplaceSchema(db);
  const commerce = createMarketplaceCommerce({ db, now: f.now });
  db.exec("CREATE TABLE contributor_submissions(plugin_id TEXT,publisher_id TEXT,status TEXT)");
  db.exec("UPDATE marketplace_products SET id='contrib-example',status='available',pricing='one_time',price_cents=1000,currency='USD' WHERE id='cash-games-manager'");
  const pub = commerce.registerPublisher({ownerUserId:3,displayName:'CreatorLab',kind:'company',nervixpayMerchantId:'merch_creator_1'});
  commerce.reviewPublisher({publisherId:pub.id,status:'approved',reason:'Verified creator',actor:'admin'});
  db.prepare("INSERT INTO contributor_submissions VALUES ('example',?,'published')").run(pub.id);
  commerce.bindOffer({publisherId:pub.id,productId:'contrib-example',actor:'admin'});
  let enabled = false;
  const linkId = 'c1111111-1111-4111-8111-111111111111';
  const configuration = {db,commerce,now:f.now,
    billing:{membershipActive:(id,role)=>id === (role==='organizer'?2:3)},
    fetchImpl:async()=>Response.json({paymentLink:{id:linkId}}),
    merchantWebhookSecret:id=>enabled && id==='merch_creator_1'?'b'.repeat(32):'',
    autoCheckoutEnabled:()=>true,
    resolvePublisherConnection:()=>({merchantId:'merch_creator_1',token:'fixture'})};
  const api = createMarketplaceAutomation(configuration);
  const receiptOnly = createMarketplaceAutomation({...configuration,receiptMerchant:'merch_creator_1',merchantWebhookSecret:()=>''});
  assert.deepEqual(api.creatorOffers(2),[]);
  commerce.creditPublisher({publisherId:pub.id,amountCents:200,reference:'offer-funding',actor:'admin'});
  assert.deepEqual(api.creatorOffers(2),[]);
  assert.deepEqual(receiptOnly.creatorOffers(2),['contrib-example']);
  enabled=true;
  assert.deepEqual(api.creatorOffers(4),[]);
  assert.deepEqual(api.creatorOffers(2),['contrib-example']);
  db.exec("UPDATE marketplace_products SET access_scope='player' WHERE id='contrib-example'");
  assert.deepEqual(api.creatorOffers(4),['contrib-example']);
  db.exec("UPDATE marketplace_products SET access_scope='organizer' WHERE id='contrib-example'");
  db.exec("UPDATE contributor_submissions SET status='revoked'");
  assert.deepEqual(api.creatorOffers(2),[]);
  db.exec("UPDATE contributor_submissions SET status='published'");
  const buy = {buyerUserId:2,productId:'contrib-example',expectedPriceCents:1000,idempotencyKey:'creator-license'};
  await assert.rejects(api.createOrderCheckout({...buy,expectedPriceCents:999}),/Price changed/);
  commerce.reserveOrder({...buy,idempotencyKey:'abandoned-quote'});
  assert.deepEqual(api.creatorOffers(2),[]);
  f.advance(901000);
  assert.deepEqual(api.creatorOffers(2),['contrib-example']);
  const checkout = await (settlement === 'receipt' ? receiptOnly : api).createOrderCheckout(buy);
  assert.equal(checkout.binding.provider_order_id, linkId);
  await assert.rejects(api.createOrderCheckout({...buy,idempotencyKey:'duplicate'}),/pending/);
  const again = await api.createOrderCheckout(buy);
  assert.deepEqual([again.checkoutUrl,again.order.id,again.replayed],[checkout.checkoutUrl,checkout.order.id,true]);
  assert.equal(commerce.hasPaidAccess(2,buy.productId),false);
  assert.deepEqual(api.creatorPurchases(2),{active:[],pending:[buy.productId],checkouts:{[buy.productId]:checkout.checkoutUrl}});
  assert.deepEqual(api.creatorPurchases(4),{active:[],pending:[],checkouts:{}});
  const nativeEvent = {event:'payment.paid',orderId:'22222222-2222-4222-8222-222222222222',
    paymentLinkId:linkId,customerReference:checkout.order.id,network:'polygon',currencyToken:'USDC',
    amountReceivedBaseUnits:'10000123',paidAt:new Date(f.now()).toISOString(),test:false,transactionId:'chain-receipt'};
  let merchant = 'wrong', receipts = [], byReference = [];
  const reader = createMarketplaceAutomation({ db, commerce, now:f.now,
    autoCheckoutEnabled:()=>true, receiptMerchant:'merch_creator_1',
    merchantWebhookSecret:()=>'', billing:{membershipActive:()=>true},
    resolvePublisherConnection:()=>({merchantId:merchant,token:'fixture'}),
    fetchImpl:async(url, options)=>{
      const listed = 'https://nervixpay.live/api/v1/payments?limit=100', own = `${listed}&customerReference=${checkout.order.id}`;
      assert.ok(url === listed || url === own, url);
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.authorization,'Bearer fixture');
      return Response.json({items:url === own ? byReference : receipts});
    } });
  const receipt = {...nativeEvent,id:nativeEvent.orderId,status:'paid',recipientWallet:'fixture',amountBaseUnits:'10000123'};
  receipts=[receipt];
  assert.equal(await reader.reconcileCreatorPayments(),0);
  merchant='merch_creator_1';
  receipts=[{test:true},{status:'pending'},{customerReference:'other'},{paymentLinkId:'other'},
    {amountBaseUnits:'9999999'},{amountReceivedBaseUnits:'9999999'},{currencyToken:'USDT'},
    {recipientWallet:''},{transactionId:''}].map(change=>({...receipt,...change}));
  assert.equal(await reader.reconcileCreatorPayments(),0);
  assert.equal(commerce.hasPaidAccess(2,buy.productId),false);
  const deliver = (overrides={},secret='b'.repeat(32)) => {
    const {rawBody,timestamp,signature} = signWebhook({...nativeEvent,...overrides},secret,f.now());
    return api.handleSignedWebhook({rawBody,signature:'t='+timestamp+',v1='+signature});
  };
  assert.throws(()=>deliver({},'wrong-secret'),/signature/);
  assert.throws(()=>deliver({amountReceivedBaseUnits:'9999999'}),/amount/);
  assert.throws(()=>deliver({amountReceivedBaseUnits:'10010000'}),/amount/);
  assert.throws(()=>deliver({test:true}),/live/);
  assert.throws(()=>deliver({customerReference:'other'}),/reference/);
  assert.throws(()=>deliver({currencyToken:'USDT'}),/asset/);
  if (settlement === 'receipt') {
    // Newer payments filled the list before this one was seen; it is found by its order.
    receipts = Array.from({length:100},(_,n)=>({...receipt,id:`other-${n}`,paymentLinkId:'other',customerReference:'other'}));
    byReference = [receipt];
    assert.equal(await reader.reconcileCreatorPayments(),1);
  } else {
    assert.equal(deliver().settled,true);
  }
  assert.equal(await reader.reconcileCreatorPayments(),0);
  assert.equal(deliver().settled,false);
  assert.throws(()=>deliver({transactionId:'different-receipt'}),/different details/);
  assert.equal(db.prepare('SELECT transaction_id FROM marketplace_payments').get().transaction_id,'chain-receipt');
  assert.deepEqual(api.creatorPurchases(2),{active:[buy.productId],pending:[],checkouts:{}});
  assert.equal(commerce.hasPaidAccess(2,buy.productId),true);
  assert.equal(commerce.balance(pub.id).posted_cents,0);
  db.exec("CREATE TABLE organizer_billing_memberships(user_id INTEGER,role TEXT,active INTEGER,expires_at TEXT); INSERT INTO organizer_billing_memberships VALUES(2,'organizer',1,'2099-01-01')");
  const tenant = createTenantSubdomains({db,now:f.now});
  assert.equal(tenant.marketPlugins(2).find(p => p.id === buy.productId).visible,0);
  tenant.setPluginVisibility(2,buy.productId,true);
  assert.equal(tenant.marketPlugins(2).find(p => p.id === buy.productId).visible,1);
  // Money that arrived but could not be applied is kept once; the payment that settled the order is not listed.
  const extra = {...receipt,id:'33333333-3333-4333-8333-333333333333',transactionId:'chain-second',amountReceivedBaseUnits:'10000456'};
  receipts=[receipt,extra,{...extra,id:'44444444-4444-4444-8444-444444444444',test:true}];
  byReference=[];
  f.advance(300000);
  assert.equal(await reader.reconcileCreatorPayments(),0);
  assert.equal(await reader.reconcileCreatorPayments(),0);
  assert.throws(()=>deliver({orderId:extra.id,transactionId:'chain-second'}),/different details/);
  assert.throws(()=>deliver({orderId:'55555555-5555-4555-8555-555555555555',transactionId:'chain-third',amountReceivedBaseUnits:'5000000'}),/amount/);
  assert.deepEqual(unmatchedPayments(db).map(p=>[p.transaction_id,p.problem,p.received_cents,p.order_id,p.creator_name]),[
    ['chain-third','second_payment',500,checkout.order.id,'CreatorLab'],['chain-second','second_payment',1000,checkout.order.id,'CreatorLab']]);
  db.exec('DROP TABLE marketplace_commerce_events');
  assert.throws(()=>deliver({orderId:'66666666-6666-4666-8666-666666666666',transactionId:'chain-fourth',amountReceivedBaseUnits:'5000000'}),/amount/,'a failed record keeps the answer');
  assert.equal(tenant.marketPlugins(4).some(p => p.id === buy.productId), false);
  assert.ok(tenant.marketPlugins(4).every(p => p.creator === 'DansiDanutz' && !p.visible));
  db.close();
});

test('a payment page is made once at a time, survives an interrupted checkout and closes with its hold', async (t) => {
  const f = fixture(), {db} = f;
  t.after(() => db.close());
  ensureMarketplaceSchema(db);
  const commerce = createMarketplaceCommerce({ db, now: f.now });
  db.exec("CREATE TABLE contributor_submissions(plugin_id TEXT,publisher_id TEXT,status TEXT)");
  db.exec("UPDATE marketplace_products SET id='contrib-example',status='available',pricing='one_time',price_cents=1000,currency='USD' WHERE id='cash-games-manager'");
  const pub = commerce.registerPublisher({ownerUserId:3,displayName:'CreatorLab',kind:'company',nervixpayMerchantId:'merch_creator_1'});
  commerce.reviewPublisher({publisherId:pub.id,status:'approved',reason:'Verified creator',actor:'admin'});
  db.prepare("INSERT INTO contributor_submissions VALUES ('example',?,'published')").run(pub.id);
  commerce.bindOffer({publisherId:pub.id,productId:'contrib-example',actor:'admin'});
  commerce.creditPublisher({publisherId:pub.id,amountCents:200,reference:'one-sale',actor:'admin'});
  let links = 0;
  const api = createMarketplaceAutomation({db,commerce,now:f.now,billing:{membershipActive:()=>true},autoCheckoutEnabled:()=>true,
    merchantWebhookSecret:()=>'b'.repeat(32),resolvePublisherConnection:()=>({merchantId:'merch_creator_1',token:'fixture'}),
    fetchImpl:async()=>Response.json({paymentLink:{id:`c1111111-1111-4111-8111-11111111111${++links}`}})});
  const buy = {buyerUserId:2,productId:'contrib-example',expectedPriceCents:1000};
  // A server that stopped here leaves a hold without a payment page.
  commerce.reserveOrder({...buy,idempotencyKey:'interrupted'});
  const [first,second] = await Promise.allSettled([api.createOrderCheckout({...buy,idempotencyKey:'a'}),api.createOrderCheckout({...buy,idempotencyKey:'a'})]);
  assert.equal(first.status,'fulfilled');
  assert.match(second.reason.message,/pending/);
  assert.equal(links,1);
  assert.equal(commerce.balance(pub.id).reserved_cents,200);
  assert.equal(api.creatorPurchases(2).checkouts['contrib-example'],first.value.checkoutUrl);
  f.advance(901000);
  assert.deepEqual(api.creatorPurchases(2),{active:[],pending:[],checkouts:{}});
});
