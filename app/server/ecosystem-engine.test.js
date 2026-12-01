// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { ensureMarketplaceSchema } from './marketplace.js';
import { createMarketplaceCommerce } from './marketplace-commerce.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { ECOSYSTEM_PLUGINS, ECOSYSTEM_TARIFFS, FOUNDING_CREATORS, MIN_CASH_HOUR_CENTS, cashHourTierSummary, ecosystemSnapshot, slotSpinMeterCents, tournamentPlayerFeeCents } from './ecosystem-plugins.js';

function billingFixture(start = '2026-12-01T10:00:00Z') {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, login TEXT NOT NULL DEFAULT 'member', nick TEXT NOT NULL DEFAULT 'Member', avatar TEXT DEFAULT '', country TEXT DEFAULT '', banned INTEGER DEFAULT 0, deleted_at TEXT, is_admin INTEGER DEFAULT 0);
    CREATE TABLE audit_log(actor TEXT, action TEXT, detail TEXT);
    CREATE TABLE tables(id TEXT PRIMARY KEY, owner_id INTEGER, private INTEGER DEFAULT 1, play_money INTEGER DEFAULT 0, chip_economy INTEGER DEFAULT 1);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY, owner_id INTEGER, private INTEGER DEFAULT 1, play_money INTEGER DEFAULT 0, status TEXT DEFAULT 'registering', start_at TEXT, entrants INTEGER DEFAULT 0);
    CREATE TABLE hands(id INTEGER PRIMARY KEY, table_id TEXT, created_at TEXT);
    CREATE TABLE organizer_chip_journals(id INTEGER PRIMARY KEY, organizer_id INTEGER, kind TEXT, amount INTEGER, created_at TEXT);
    INSERT INTO users(id, login, nick, is_admin) VALUES (1,'admin','Admin',1),(2,'organizer','ClubHost',0),(3,'creator','SlotBuilder',0),(4,'buyer2','ClubHost2',0);
  `);
  let time = Date.parse(start);
  return { db, now: () => time, advance: (ms) => { time += ms; } };
}

test('ecosystem registry publishes Founding Creators (DansiDanutz, NervixPay, Nervix World) and first launch plugins', () => {
  const snap = ecosystemSnapshot();
  assert.equal(snap.platform.name, 'OpenPlayers.live');
  assert.equal(snap.platform.open_source_repo, 'OpenPoker4all/OpenPoker');
  assert.deepEqual(FOUNDING_CREATORS.map((c) => c.handle), ['DansiDanutz', 'NervixPay', 'NervixWorld']);
  const ids = new Set(ECOSYSTEM_PLUGINS.map((p) => p.id));
  for (const required of ['cash-games-manager', 'tournaments-manager', 'spin-and-go-manager', 'nervixpay-commerce', 'nervix-world-bridge', 'cash-chips-pack', 'squeeze-3d', 'rake-lab']) {
    assert.ok(ids.has(required), `missing founding plugin ${required}`);
  }
  assert.equal(tournamentPlayerFeeCents(0), 0);
  assert.equal(tournamentPlayerFeeCents(40), 1400);
  assert.equal(tournamentPlayerFeeCents(100), 2500);
  assert.equal(tournamentPlayerFeeCents(120), 3000);
  assert.equal(slotSpinMeterCents(0), 0);
  assert.equal(slotSpinMeterCents(1), 75);
  assert.equal(slotSpinMeterCents(2500), 225);
});

test('creator plugin auto-pauses when royalty credits drop below commission and auto-resumes on top-up', () => {
  const f = billingFixture();
  ensureMarketplaceSchema(f.db);
  const commerce = createMarketplaceCommerce({ db: f.db, now: f.now });

  // Configure a $10/month plugin (20% royalty = 200 cents)
  f.db.prepare("UPDATE marketplace_products SET status='available', pricing='monthly', price_cents=1000, currency='USD' WHERE id='cash-games-manager'").run();
  const pub = commerce.registerPublisher({ ownerUserId: 3, displayName: 'NervixPay', kind: 'company', nervixpayMerchantId: 'merch_nervix_1' });
  commerce.reviewPublisher({ publisherId: pub.id, status: 'approved', actor: 'admin', reason: 'Verified founding partner' });
  commerce.bindOffer({ productId: 'cash-games-manager', publisherId: pub.id, actor: 'admin' });

  // With 0 credits, listing is immediately paused_low_credits
  let health = commerce.publisherOfferHealth(pub.id);
  assert.equal(health.offers[0].availability_state, 'paused_low_credits');
  assert.equal(ecosystemSnapshot({ commerce }).plugins.find((p) => p.id === 'cash-games-manager').paused_low_credits, true);

  // Creator tops up exactly $2.00 (200 cents = enough for 1 sale) -> auto-resumes to active
  commerce.creditPublisher({ publisherId: pub.id, amountCents: 200, reference: 'topup-1', actor: 'admin' });
  health = commerce.publisherOfferHealth(pub.id);
  assert.equal(health.offers[0].availability_state, 'active');

  // Organizer buys plugin -> reserves & settles 200 cents -> credits hit 0 -> auto-pauses for next buyer
  const order = commerce.reserveOrder({ buyerUserId: 2, productId: 'cash-games-manager', idempotencyKey: 'buy-1' });
  commerce.bindPayment({ orderId: order.id, providerOrderId: 'np-ord-1', merchantId: 'merch_nervix_1', network: 'bnb', token: 'USDT', amountBaseUnits: '10000000' });
  commerce.settleOrder({ providerOrderId: 'np-ord-1', paymentId: 'np-pay-1', merchantId: 'merch_nervix_1', network: 'bnb', token: 'USDT', amountBaseUnits: '10000000', paidAt: new Date(f.now() + 1000).toISOString() });

  // Existing buyer retains paid access, while listing is paused_low_credits and next buyer is blocked
  assert.equal(commerce.hasPaidAccess(2, 'cash-games-manager', f.now() + 2000), true);
  assert.equal(commerce.publisherOfferHealth(pub.id).offers[0].availability_state, 'paused_low_credits');
  assert.throws(() => commerce.reserveOrder({ buyerUserId: 4, productId: 'cash-games-manager', idempotencyKey: 'buy-2' }), (e) => e.code === 'publisher_credit_required');

  // Creator tops up $5 -> listing auto-resumes immediately
  commerce.creditPublisher({ publisherId: pub.id, amountCents: 500, reference: 'topup-2', actor: 'admin' });
  assert.equal(commerce.publisherOfferHealth(pub.id).offers[0].availability_state, 'active');
  const nextOrder = commerce.reserveOrder({ buyerUserId: 4, productId: 'cash-games-manager', idempotencyKey: 'buy-2' });
  assert.equal(nextOrder.status, 'awaiting_payment');
});

test('first-card-dealt billing charges Hour 1 on deal, Table Edit mints new immutable ID, and Tournament charges per registered player', () => {
  const f = billingFixture();
  const billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  billing.credit({ userId: 2, amountCents: 5000, reference: 'org-seed', actor: 1 });
  billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'sub-1' }); // -900 -> 4100

  // Pre-deal seating check passes without charging while funded, then first-card-dealt charges Hour 1 ($5 = 500c) once
  assert.equal(billing.canStartCashOnFirstDeal({ userId: 2, tableId: 'tbl-1' }), true);
  assert.equal(billing.account(2).balance_cents, 4100);
  const firstDeal = billing.startCashOnFirstDeal({ userId: 2, tableId: 'tbl-1' });
  assert.equal(firstDeal.ok, true);
  assert.equal(firstDeal.charged, true);
  assert.equal(billing.account(2).balance_cents, 3600);
  const secondDeal = billing.startCashOnFirstDeal({ userId: 2, tableId: 'tbl-1' });
  assert.equal(secondDeal.ok, true);
  assert.equal(secondDeal.charged, false);
  assert.equal(billing.account(2).balance_cents, 3600);

  // Edit Cash Table deducts $2 (200c) and mints a new immutable Table ID
  const edited = billing.editCashTable({
    userId: 2, oldTableId: 'tbl-1', idempotencyKey: 'edit-1', payload: 'blinds-2-4',
    edit: () => ({ id: 'tbl-2' }),
  });
  assert.deepEqual(edited, { oldTableId: 'tbl-1', id: 'tbl-2' });
  assert.equal(billing.account(2).balance_cents, 3400);
  assert.equal(billing.cashSession(2, 'tbl-1').active, 0);
  // Idempotent replay does not charge again
  assert.deepEqual(billing.editCashTable({ userId: 2, oldTableId: 'tbl-1', idempotencyKey: 'edit-1', payload: 'blinds-2-4', edit: () => ({ id: 'tbl-should-not-run' }) }), edited);
  assert.equal(billing.account(2).balance_cents, 3400);

  // Tournament per-registered-player platform fee participates atomically inside an outer BEGIN IMMEDIATE transaction
  f.db.exec('BEGIN IMMEDIATE');
  const metered = billing.chargeTournamentEntrants({ userId: 2, tournamentId: 'mtt-1', entrants: 40 });
  f.db.exec('COMMIT');
  assert.equal(metered.charged, true);
  assert.equal(metered.fee_cents, 1400);
  assert.equal(billing.account(2).balance_cents, 2000);
  // Idempotent replay for same tournamentId does not charge twice
  const replay = billing.chargeTournamentEntrants({ userId: 2, tournamentId: 'mtt-1', entrants: 40 });
  assert.equal(replay.charged, false);
  assert.equal(replay.replayed, true);
  assert.equal(billing.account(2).balance_cents, 2000);

  // Insufficient credit blocks first-card-dealt cleanly
  const broke = billing.startCashOnFirstDeal({ userId: 3, tableId: 'tbl-broke' });
  assert.equal(broke.ok, false);
  assert.equal(broke.code, 'membership_required');
  assert.equal(ECOSYSTEM_TARIFFS.table_edit_cents, 200);
});

test('organizer club can configure custom Cash Chip display unit (EUR, USD, RON, PTS) without altering legacy schema', () => {
  const f = billingFixture();
  const billing = createOrganizerBilling({ db: f.db, now: f.now, mode: 'enforce' });
  const clubs = createOrganizerClubs({ db: f.db, now: f.now });
  billing.credit({ userId: 2, amountCents: 900, reference: 'club-sub', actor: 1 });
  billing.subscribe({ userId: 2, role: 'organizer', idempotencyKey: 'club-sub-1' });
  clubs.updateProfile({ ownerId: 2, actorId: 2, name: 'Bucharest Club', description: 'Private social poker club', entryFeeCents: 0 });

  assert.equal(clubs.profile(2, 2).chipUnit, 'PTS');
  const updated = clubs.setChipUnit({ ownerId: 2, actorId: 2, chipUnit: 'ron', chipUnitNote: '100 Cash Chips = 100 RON club scale' });
  assert.deepEqual(updated, { ownerId: 2, chipUnit: 'RON', chipUnitNote: '100 Cash Chips = 100 RON club scale' });
  assert.equal(clubs.profile(2, 2).chipUnit, 'RON');
  assert.equal(clubs.profile(2, 2).chipUnitNote, '100 Cash Chips = 100 RON club scale');
  assert.throws(() => clubs.setChipUnit({ ownerId: 2, actorId: 3, chipUnit: 'EUR' }), (e) => e.code === 'owner_required');
});

test('volume hourly pricing decreases with more played hours and strictly enforces the $1/hr hard floor (never free or too cheap)', () => {
  const start = cashHourTierSummary(0);
  assert.equal(start.next_hour_cents, 500);
  assert.equal(start.hours_until_next_discount, 50);
  assert.equal(start.next_discount_cents, 400);
  assert.equal(start.floor_cents, MIN_CASH_HOUR_CENTS);
  assert.equal(start.at_floor, false);

  const tier2 = cashHourTierSummary(50);
  assert.equal(tier2.next_hour_cents, 400);
  assert.equal(tier2.hours_until_next_discount, 50);
  assert.equal(tier2.next_discount_cents, 300);

  const tier3 = cashHourTierSummary(100);
  assert.equal(tier3.next_hour_cents, 300);
  assert.equal(tier3.hours_until_next_discount, 100);
  assert.equal(tier3.next_discount_cents, 200);

  const tier4 = cashHourTierSummary(200);
  assert.equal(tier4.next_hour_cents, 200);
  assert.equal(tier4.hours_until_next_discount, 300);
  assert.equal(tier4.next_discount_cents, 100);

  // Even at massive volume (500, 5000, 100000 hours), rate never drops below $1.00/hr hard floor
  for (const highHours of [500, 5000, 100000]) {
    const floor = cashHourTierSummary(highHours);
    assert.equal(floor.next_hour_cents, 100);
    assert.equal(floor.at_floor, true);
    assert.equal(floor.hours_until_next_discount, null);
    assert.ok(floor.next_hour_cents >= MIN_CASH_HOUR_CENTS);
  }
});
