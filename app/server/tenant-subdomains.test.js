// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  normalizeSlug,
  validateClubSlug,
  parseTenantHost,
  isAllowedTenantHost,
  createTenantSubdomains,
} from './tenant-subdomains.js';

const clubCasinoSource = readFileSync(new URL('../src/pages/ClubCasinoSite.tsx', import.meta.url), 'utf8');
const organizerBillingSource = readFileSync(new URL('../src/components/OrganizerBilling.tsx', import.meta.url), 'utf8');

test('public club casino renders owned plugins and a Marketplace journey', () => {
  assert.match(clubCasinoSource, /<main className="page th-shell op-club-site"/, "Use the scrollable page inside both app shells");
  assert.match(clubCasinoSource, /casino\.plugins/);
  assert.match(clubCasinoSource, /Marketplace/);
  assert.match(clubCasinoSource, /navigate\('\/marketplace'\)/);
});

test('Organizer workspace shows the provisioned casino and Marketplace actions', () => {
  assert.match(organizerBillingSource, /account\.casino/);
  assert.match(organizerBillingSource, /Open my casino/);
  assert.match(organizerBillingSource, /Browse Marketplace/);
});

test('parseTenantHost distinguishes main hub, creator studio, organizer casinos, and reserved/invalid hosts', () => {
  assert.equal(parseTenantHost('openplayers.live').kind, 'hub');
  assert.equal(parseTenantHost('www.openplayers.live').kind, 'hub');
  assert.deepEqual(parseTenantHost('creator.openplayers.live').kind, 'creator');
  assert.equal(parseTenantHost('red-club.openplayers.live').kind, 'casino');
  assert.equal(parseTenantHost('red-club.openplayers.live').subdomain, 'red-club');
  assert.equal(parseTenantHost('admin.openplayers.live').kind, 'invalid');
  assert.equal(parseTenantHost('a.b.openplayers.live').kind, 'invalid');
  assert.equal(isAllowedTenantHost('red-club.openplayers.live'), true);
  assert.equal(isAllowedTenantHost('creator.openplayers.live'), true);
  assert.equal(isAllowedTenantHost('admin.openplayers.live'), false);
});

test('validateClubSlug rejects reserved names, short strings, and invalid characters', () => {
  assert.equal(validateClubSlug('red-club').ok, true);
  assert.equal(validateClubSlug('ab').ok, false);
  assert.equal(validateClubSlug('creator').ok, false);
  assert.equal(validateClubSlug('admin').ok, false);
  assert.equal(validateClubSlug('bad--slug').ok, false);
  assert.equal(normalizeSlug('Red Club $$$ VIP!'), 'red-club-vip');
});

test('createTenantSubdomains auto-assigns unique slugs, enforces ownership & active subscription, and pauses expired casinos', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE organizer_billing_memberships(user_id INTEGER, role TEXT, active INTEGER, expires_at TEXT, PRIMARY KEY(user_id, role));
    CREATE TABLE organizer_club_profiles(owner_id INTEGER PRIMARY KEY, name TEXT, description TEXT, entry_fee_cents INTEGER DEFAULT 100);
    CREATE TABLE tables(id TEXT PRIMARY KEY, name TEXT, game TEXT, sb INTEGER, bb INTEGER, min_buyin INTEGER, max_buyin INTEGER, seats INTEGER, rake_percent INTEGER, rake_cap INTEGER, owner_id INTEGER, private INTEGER, play_money INTEGER, enabled INTEGER);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY, name TEXT, mode TEXT, buyin INTEGER, fee INTEGER, starting_stack INTEGER, status TEXT, start_at TEXT, entrants INTEGER, owner_id INTEGER, private INTEGER, play_money INTEGER, enabled INTEGER);
    CREATE TABLE marketplace_products(id TEXT PRIMARY KEY, slug TEXT, name TEXT, summary TEXT, category TEXT, status TEXT);
    CREATE TABLE marketplace_entitlements(product_id TEXT, user_id INTEGER, status TEXT, expires_at TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE marketplace_orders(id TEXT PRIMARY KEY, status TEXT);
    CREATE TABLE marketplace_paid_access(order_id TEXT, product_id TEXT, user_id INTEGER, status TEXT, starts_at TEXT, expires_at TEXT);
    INSERT INTO users VALUES (1, 'Dan', '', 'RO', 0, NULL), (2, 'Alex', '', 'RO', 0, NULL);
    INSERT INTO organizer_billing_memberships VALUES (1, 'organizer', 1, '2099-01-01T00:00:00Z');
    INSERT INTO organizer_club_profiles VALUES (1, 'Dan Royal Club', 'Nightly poker room', 0);
    INSERT INTO tables VALUES ('live-table', 'Live table', 'holdem', 1, 2, 20, 200, 6, 3, 10, 1, 1, 0, 1), ('disabled-table', 'Disabled table', 'holdem', 1, 2, 20, 200, 6, 3, 10, 1, 1, 0, 0);
    INSERT INTO tournaments VALUES ('live-event', 'Live event', 'MTT', 100, 10, 10000, 'registering', '2099-01-01T00:00:00Z', 2, 1, 1, 0, 1), ('disabled-event', 'Disabled event', 'MTT', 100, 10, 10000, 'registering', '2099-01-01T00:00:00Z', 2, 1, 1, 0, 0);
    INSERT INTO marketplace_products VALUES ('live-plugin', 'live-plugin', 'Live Plugin', 'Public summary', 'extensions', 'available'), ('paid-plugin', 'paid-plugin', 'Paid Plugin', 'Settled license', 'extensions', 'available'), ('disabled-plugin', 'disabled-plugin', 'Disabled Plugin', 'Not public', 'extensions', 'archived'), ('expired-plugin', 'expired-plugin', 'Expired Plugin', 'Expired', 'tools', 'available');
    INSERT INTO marketplace_entitlements(product_id,user_id,status,expires_at) VALUES ('live-plugin', 1, 'active', NULL), ('disabled-plugin', 1, 'active', NULL), ('expired-plugin', 1, 'active', '2020-01-01T00:00:00Z');
    INSERT INTO marketplace_orders VALUES ('paid-order', 'paid');
    INSERT INTO marketplace_paid_access VALUES ('paid-order', 'paid-plugin', 1, 'active', '2026-01-01T00:00:00Z', NULL);
  `);

  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live' });
  const slug1 = tenants.ensureClubSlug(1, 'Dan Royal Club');
  assert.equal(slug1, 'dan-royal-club');

  // Second organizer with same name automatically gets a unique suffix.
  const slug2 = tenants.ensureClubSlug(2, 'Dan Royal Club');
  assert.equal(slug2, 'dan-royal-club-2');

  // Active organizer resolves as live casino.
  assert.deepEqual(tenants.resolveCasinoBySlug('dan-royal-club').plugins, []);
  assert.throws(() => tenants.setPluginVisibility(2, 'live-plugin', true), /Organizer/);
  assert.throws(() => tenants.setPluginVisibility(1, 'expired-plugin', true), /active/);
  assert.throws(() => tenants.setPluginVisibility(1, 'disabled-plugin', true), /active/);
  tenants.setPluginVisibility(1, 'live-plugin', true);
  const live = tenants.resolveCasinoBySlug('dan-royal-club');
  assert.equal(live.active, true);
  assert.equal(live.url, 'https://dan-royal-club.openplayers.live');
  assert.equal(live.name, 'Dan Royal Club');
  assert.deepEqual(live.liveTables.map((table) => table.id), ['live-table']);
  assert.deepEqual(live.liveTournaments.map((event) => event.id), ['live-event']);
  assert.deepEqual(live.plugins.map((plugin) => plugin.id), ['live-plugin']);

  tenants.setPluginVisibility(1, 'paid-plugin', true);
  db.exec("UPDATE marketplace_products SET status='archived' WHERE id='paid-plugin'");
  assert.deepEqual(tenants.resolveCasinoBySlug('dan-royal-club').plugins.map((plugin) => plugin.id).sort(), ['live-plugin', 'paid-plugin'],
    'a withdrawn listing remains installed only through its settled paid license');

  tenants.setPluginVisibility(1, 'live-plugin', false);
  assert.deepEqual(tenants.resolveCasinoBySlug('dan-royal-club').plugins.map((plugin) => plugin.id), ['paid-plugin']);
  tenants.setPluginVisibility(1, 'live-plugin', true);
  db.exec("UPDATE marketplace_entitlements SET status='revoked' WHERE product_id='live-plugin'");
  assert.deepEqual(tenants.resolveCasinoBySlug('dan-royal-club').plugins.map((plugin) => plugin.id), ['paid-plugin']);

  db.exec("UPDATE marketplace_entitlements SET status='active', updated_at='2027-01-02' WHERE product_id='live-plugin'");
  assert.deepEqual(tenants.resolveCasinoBySlug('dan-royal-club').plugins.map((plugin) => plugin.id), ['paid-plugin'], 'new manual access needs fresh permission');

  // Expired/inactive organizer resolves as paused casino.
  const paused = tenants.resolveCasinoBySlug('dan-royal-club-2');
  assert.equal(paused.active, false);
  assert.match(paused.message, /paused/i);

  // Owner can rename their club website URL; non-owner or duplicate slug is rejected.
  const updated = tenants.setClubSlug({ ownerId: 1, actorId: 1, slug: 'royal-aces' });
  assert.equal(updated.url, 'https://royal-aces.openplayers.live');
  assert.throws(() => tenants.setClubSlug({ ownerId: 1, actorId: 2, slug: 'stolen' }), /owner/i);
  assert.throws(() => tenants.setClubSlug({ ownerId: 1, actorId: 1, slug: 'dan-royal-club-2' }), /already taken/i);
  assert.throws(() => tenants.setClubSlug({ ownerId: 2, actorId: 2, slug: 'alex-club' }), /membership required/i);
});

test('listCreators queries marketplace_publishers and marketplace_commerce_offers schema accurately', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE marketplace_publishers(id TEXT PRIMARY KEY, owner_user_id INTEGER UNIQUE, display_name TEXT, kind TEXT, status TEXT);
    CREATE TABLE marketplace_products(id TEXT PRIMARY KEY, name TEXT, category TEXT, summary TEXT, status TEXT);
    CREATE TABLE marketplace_commerce_offers(product_id TEXT PRIMARY KEY, publisher_id TEXT);
    INSERT INTO users VALUES (10, 'DevAlice', '', 'RO', 0, NULL);
    INSERT INTO marketplace_publishers VALUES ('pub-1', 10, 'Alice Poker Labs', 'company', 'approved');
    INSERT INTO marketplace_products VALUES ('turbo-hud', 'Turbo HUD', 'Tools', 'Clean live stats', 'available');
    INSERT INTO marketplace_commerce_offers VALUES ('turbo-hud', 'pub-1');
  `);
  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live' });
  const creators = tenants.listCreators();
  assert.equal(creators.length, 1);
  assert.equal(creators[0].name, 'Alice Poker Labs');
  assert.equal(creators[0].studioUrl, 'https://creator.openplayers.live/@alice-poker-labs');
  assert.equal(creators[0].pluginCount, 1);
  assert.equal(creators[0].plugins[0].id, 'turbo-hud');
});

test('resolveCasinoBySlug returns club branding, chip unit, tiers, enabled tables, plugins, reputation and membership status', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE organizer_billing_memberships(user_id INTEGER, role TEXT, active INTEGER, expires_at TEXT, PRIMARY KEY(user_id, role));
    CREATE TABLE organizer_club_profiles(owner_id INTEGER PRIMARY KEY, name TEXT, description TEXT, entry_fee_cents INTEGER DEFAULT 100);
    CREATE TABLE organizer_club_chip_settings(owner_id INTEGER PRIMARY KEY, chip_unit TEXT, chip_unit_note TEXT, updated_at TEXT);
    CREATE TABLE organizer_club_members(organizer_id INTEGER, user_id INTEGER, status TEXT, message TEXT, created_at TEXT, updated_at TEXT, PRIMARY KEY(organizer_id, user_id));
    CREATE TABLE organizer_club_votes(organizer_id INTEGER, user_id INTEGER, stars INTEGER, PRIMARY KEY(organizer_id, user_id));
    CREATE TABLE tables(id TEXT PRIMARY KEY, owner_id INTEGER, private INTEGER, play_money INTEGER, enabled INTEGER, name TEXT, game TEXT, sb INTEGER, bb INTEGER, min_buyin INTEGER, max_buyin INTEGER, seats INTEGER, rake_percent INTEGER, rake_cap INTEGER);
    CREATE TABLE club_subscription_tiers(id TEXT PRIMARY KEY, organizer_id INTEGER, slug TEXT, name TEXT, description TEXT, period TEXT, price_cents INTEGER, included_club_chips INTEGER, includes_world_salon INTEGER, active INTEGER, created_at TEXT, updated_at TEXT);
    CREATE TABLE marketplace_products(id TEXT PRIMARY KEY, name TEXT, category TEXT, summary TEXT, status TEXT, slug TEXT);
    CREATE TABLE marketplace_entitlements(id TEXT PRIMARY KEY, product_id TEXT, user_id INTEGER, status TEXT, expires_at TEXT, updated_at TEXT);
    CREATE TABLE marketplace_orders(id TEXT PRIMARY KEY, product_id TEXT, buyer_user_id INTEGER, status TEXT);
    CREATE TABLE marketplace_paid_access(id TEXT PRIMARY KEY, order_id TEXT, product_id TEXT, user_id INTEGER, status TEXT, starts_at TEXT, expires_at TEXT);

    INSERT INTO users VALUES (1, 'OwnerDan', 'a.png', 'RO', 0, NULL), (3, 'MemberBob', '', 'RO', 0, NULL);
    INSERT INTO organizer_billing_memberships VALUES (1, 'organizer', 1, '2099-01-01T00:00:00Z');
    INSERT INTO organizer_club_profiles VALUES (1, 'Royal Casino', 'VIP room', 0);
    INSERT INTO organizer_club_chip_settings VALUES (1, 'EUR', '1 EUR club chip', '2026-01-01T00:00:00Z');
    INSERT INTO organizer_club_members VALUES (1, 3, 'approved', '', '2026-01-01', '2026-01-01');
    INSERT INTO organizer_club_votes VALUES (1, 3, 5);
    INSERT INTO tables VALUES ('t1', 1, 1, 0, 1, 'VIP Holdem', 'holdem', 50, 100, 10000, 20000, 6, 5, 300);
    INSERT INTO tables VALUES ('t-disabled', 1, 1, 0, 0, 'Hidden Disabled', 'holdem', 50, 100, 10000, 20000, 6, 5, 300);
    INSERT INTO club_subscription_tiers VALUES ('tier-1', 1, 'vip', 'VIP Pass', 'All access', 'monthly', 2500, 25000, 1, 1, '2026-01-01', '2026-01-01');
    INSERT INTO marketplace_products VALUES ('squeeze-3d', '3D Card Squeeze', 'customization', 'Peel cards in 3D', 'available', 'squeeze-3d');
    INSERT INTO marketplace_entitlements VALUES ('ent-1', 'squeeze-3d', 1, 'active', NULL, CURRENT_TIMESTAMP);
  `);

  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live' });
  tenants.ensureClubSlug(1, 'Royal Casino');

  tenants.setPluginVisibility(1, 'squeeze-3d', true);
  const ownerView = tenants.resolveCasinoBySlug('royal-casino', { viewerId: 1 });
  assert.equal(ownerView.membershipStatus, 'owner');
  assert.equal(ownerView.chipUnit, 'EUR');
  assert.equal(ownerView.chipUnitNote, '1 EUR club chip');
  assert.ok(ownerView.badge?.monogram);
  assert.deepEqual({ ...ownerView.reputation }, { votes: 1, stars: 5 });
  assert.equal(ownerView.liveTables.length, 1);
  assert.equal(ownerView.liveTables[0].id, 't1');
  assert.equal(ownerView.tiers.length, 1);
  assert.equal(ownerView.tiers[0].includes_world_salon, true);
  assert.equal(ownerView.plugins.length, 1);
  assert.equal(ownerView.plugins[0].id, 'squeeze-3d');

  const memberView = tenants.resolveCasinoBySlug('royal-casino', { viewerId: 3 });
  assert.equal(memberView.membershipStatus, 'approved');
});

test('listCreators includes published contributor_submissions plugins alongside marketplace_commerce_offers', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE marketplace_publishers(id TEXT PRIMARY KEY, owner_user_id INTEGER UNIQUE, display_name TEXT, kind TEXT, status TEXT);
    CREATE TABLE marketplace_products(id TEXT PRIMARY KEY, name TEXT, category TEXT, summary TEXT, status TEXT);
    CREATE TABLE marketplace_commerce_offers(product_id TEXT PRIMARY KEY, publisher_id TEXT);
    CREATE TABLE contributor_submissions(id TEXT PRIMARY KEY, user_id INTEGER, publisher_id TEXT, plugin_id TEXT, pr_number INTEGER, head_sha TEXT, notes TEXT, proof_json TEXT, status TEXT);
    INSERT INTO users VALUES (2, 'DansiDanutz', '', 'RO', 0, NULL);
    INSERT INTO marketplace_publishers VALUES ('pub-dan', 2, 'DansiDanutz', 'individual', 'approved');
    INSERT INTO marketplace_products VALUES ('contrib-rake-lab', 'Rake Lab', 'extensions', 'Interactive rake comparison workbench', 'available');
    INSERT INTO contributor_submissions VALUES ('sub-1', 2, 'pub-dan', 'rake-lab', 1, 'abc', 'notes', '{}', 'published');
  `);
  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live' });
  const creators = tenants.listCreators();
  assert.equal(creators.length, 1);
  assert.equal(creators[0].pluginCount, 1);
  assert.equal(creators[0].plugins[0].id, 'contrib-rake-lab');
  assert.equal(creators[0].plugins[0].name, 'Rake Lab');
});

test('setClubSlug enforces 7-day rename cooldown, prevents alias hijacking, and resolves retired slug redirects', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE organizer_billing_memberships(user_id INTEGER, role TEXT, active INTEGER, expires_at TEXT, PRIMARY KEY(user_id, role));
    CREATE TABLE organizer_club_profiles(owner_id INTEGER PRIMARY KEY, name TEXT, description TEXT, entry_fee_cents INTEGER DEFAULT 100);
    INSERT INTO users VALUES (1, 'OwnerOne', '', 'RO', 0, NULL), (2, 'OwnerTwo', '', 'RO', 0, NULL), (3, 'OwnerThree', '', 'RO', 0, NULL);
    INSERT INTO organizer_billing_memberships VALUES
      (1, 'organizer', 1, '2099-01-01T00:00:00Z'),
      (2, 'organizer', 1, '2099-01-01T00:00:00Z'),
      (3, 'organizer', 1, '2099-01-01T00:00:00Z');
    INSERT INTO organizer_club_profiles VALUES (1, 'Royal Club', 'VIP', 0);
  `);

  let clock = Date.parse('2026-12-01T12:00:00Z');
  const tenants = createTenantSubdomains({ db, now: () => clock, baseDomain: 'openplayers.live' });

  // Initial auto-slug allows one immediate customization.
  assert.equal(tenants.ensureClubSlug(1, 'Royal Club'), 'royal-club');
  const firstRename = tenants.setClubSlug({ ownerId: 1, actorId: 1, slug: 'royal-aces' });
  assert.equal(firstRename.slug, 'royal-aces');
  assert.ok(firstRename.nextRenameAt);

  // Idempotent save with identical slug is permitted inside cooldown.
  assert.equal(tenants.setClubSlug({ ownerId: 1, actorId: 1, slug: 'royal-aces' }).slug, 'royal-aces');

  // Second rename within 7 days fails with 429 cooldown.
  clock += 2 * 24 * 60 * 60 * 1000;
  assert.throws(
    () => tenants.setClubSlug({ ownerId: 1, actorId: 1, slug: 'royal-crown' }),
    (err) => err.status === 429 && err.code === 'SLUG_RENAME_COOLDOWN',
  );

  // Retired alias cannot be hijacked by another club, nor claimed automatically by ensureClubSlug.
  assert.throws(
    () => tenants.setClubSlug({ ownerId: 2, actorId: 2, slug: 'royal-club' }),
    (err) => err.status === 409 && err.code === 'SLUG_RESERVED_BY_OTHER_CLUB',
  );
  assert.equal(tenants.ensureClubSlug(3, 'Royal Club'), 'royal-club-2');

  // After 7 days, owner can rename again; all retired slugs redirect to the newest canonical slug.
  clock += 5 * 24 * 60 * 60 * 1000 + 1000;
  const secondRename = tenants.setClubSlug({ ownerId: 1, actorId: 1, slug: 'royal-crown' });
  assert.equal(secondRename.slug, 'royal-crown');

  assert.equal(tenants.resolveSlugRedirect('royal-crown'), null);
  assert.deepEqual(tenants.resolveSlugRedirect('royal-club'), {
    fromSlug: 'royal-club',
    toSlug: 'royal-crown',
    ownerId: 1,
    url: 'https://royal-crown.openplayers.live',
    previewPath: '/c/royal-crown',
  });
  assert.deepEqual(tenants.resolveSlugRedirect('royal-aces'), {
    fromSlug: 'royal-aces',
    toSlug: 'royal-crown',
    ownerId: 1,
    url: 'https://royal-crown.openplayers.live',
    previewPath: '/c/royal-crown',
  });

  const resolvedAlias = tenants.resolveCasinoBySlug('royal-aces');
  assert.equal(resolvedAlias.slug, 'royal-crown');
  assert.equal(resolvedAlias.redirectedFrom, 'royal-aces');
  assert.equal(resolvedAlias.url, 'https://royal-crown.openplayers.live');

  // Original owner can reclaim their own retired alias once cooldown elapses again.
  clock += 7 * 24 * 60 * 60 * 1000 + 1000;
  const reclaimed = tenants.setClubSlug({ ownerId: 1, actorId: 1, slug: 'royal-aces' });
  assert.equal(reclaimed.slug, 'royal-aces');
  assert.equal(tenants.resolveSlugRedirect('royal-aces'), null);
  assert.equal(tenants.resolveSlugRedirect('royal-crown')?.toSlug, 'royal-aces');
});

test('a Club casino card shows the rake its cash table really takes', () => {
  // A table without its own rake terms pays the site rake (cash-rake.js), not "no rake".
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE organizer_billing_memberships(user_id INTEGER, role TEXT, active INTEGER, expires_at TEXT, PRIMARY KEY(user_id, role));
    CREATE TABLE organizer_club_profiles(owner_id INTEGER PRIMARY KEY, name TEXT, description TEXT, entry_fee_cents INTEGER DEFAULT 100);
    CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE tables(id TEXT PRIMARY KEY, name TEXT, game TEXT, sb INTEGER, bb INTEGER, min_buyin INTEGER, max_buyin INTEGER, seats INTEGER, rake_percent INTEGER, rake_cap INTEGER, owner_id INTEGER, private INTEGER, play_money INTEGER, enabled INTEGER, chip_economy INTEGER);
    CREATE TABLE marketplace_products(id TEXT PRIMARY KEY, slug TEXT, name TEXT, summary TEXT, category TEXT, status TEXT);
    CREATE TABLE marketplace_entitlements(product_id TEXT, user_id INTEGER, status TEXT, expires_at TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE marketplace_orders(id TEXT PRIMARY KEY, status TEXT);
    CREATE TABLE marketplace_paid_access(order_id TEXT, product_id TEXT, user_id INTEGER, status TEXT, starts_at TEXT, expires_at TEXT);
    INSERT INTO users VALUES (1, 'Dan', '', 'RO', 0, NULL);
    INSERT INTO organizer_billing_memberships VALUES (1, 'organizer', 1, '2099-01-01T00:00:00Z');
    INSERT INTO organizer_club_profiles VALUES (1, 'Rake Club', '', 0);
    INSERT INTO settings VALUES ('rake_percent', '3'), ('rake_cap', '200');
    INSERT INTO tables VALUES
      ('own-terms', 'Own terms', 'holdem', 1, 2, 20, 200, 6, 2, 150, 1, 1, 0, 1, 1),
      ('site-terms', 'Site terms', 'holdem', 1, 2, 20, 200, 9, NULL, NULL, 1, 1, 0, 1, 0);
  `);
  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live' });
  tenants.ensureClubSlug(1, 'Rake Club');
  const rake = Object.fromEntries(tenants.resolveCasinoBySlug('rake-club').liveTables
    .map((table) => [table.id, [table.rake_percent, table.rake_cap]]));
  assert.deepEqual(rake, { 'own-terms': [2, 150], 'site-terms': [3, 200] });
  db.exec("DELETE FROM settings");
  const defaults = tenants.resolveCasinoBySlug('rake-club').liveTables.find((table) => table.id === 'site-terms');
  assert.deepEqual([defaults.rake_percent, defaults.rake_cap], [5, 300]);
});

test('a running Club cash table shows the rake it was started with, not newer site settings', () => {
  // A running table keeps the rake it was built with (table.js); site settings apply to the next one.
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE organizer_billing_memberships(user_id INTEGER, role TEXT, active INTEGER, expires_at TEXT, PRIMARY KEY(user_id, role));
    CREATE TABLE organizer_club_profiles(owner_id INTEGER PRIMARY KEY, name TEXT, description TEXT, entry_fee_cents INTEGER DEFAULT 100);
    CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE tables(id TEXT PRIMARY KEY, name TEXT, game TEXT, sb INTEGER, bb INTEGER, min_buyin INTEGER, max_buyin INTEGER, seats INTEGER, rake_percent INTEGER, rake_cap INTEGER, owner_id INTEGER, private INTEGER, play_money INTEGER, enabled INTEGER, chip_economy INTEGER);
    CREATE TABLE marketplace_products(id TEXT PRIMARY KEY, slug TEXT, name TEXT, summary TEXT, category TEXT, status TEXT);
    CREATE TABLE marketplace_entitlements(product_id TEXT, user_id INTEGER, status TEXT, expires_at TEXT, updated_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE marketplace_orders(id TEXT PRIMARY KEY, status TEXT);
    CREATE TABLE marketplace_paid_access(order_id TEXT, product_id TEXT, user_id INTEGER, status TEXT, starts_at TEXT, expires_at TEXT);
    INSERT INTO users VALUES (1, 'Dan', '', 'RO', 0, NULL);
    INSERT INTO organizer_billing_memberships VALUES (1, 'organizer', 1, '2099-01-01T00:00:00Z');
    INSERT INTO organizer_club_profiles VALUES (1, 'Rake Club', '', 0);
    INSERT INTO settings VALUES ('rake_percent', '3'), ('rake_cap', '200');
    INSERT INTO tables VALUES
      ('running', 'Running', 'holdem', 1, 2, 20, 200, 6, NULL, NULL, 1, 1, 0, 1, 0),
      ('waiting', 'Waiting', 'holdem', 1, 2, 20, 200, 6, NULL, NULL, 1, 1, 0, 1, 0);
  `);
  const running = new Map([['running', { rakePercent: 5, rakeCap: 300 }]]);
  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live', liveTableRake: (id) => running.get(id) ?? null });
  tenants.ensureClubSlug(1, 'Rake Club');
  const rake = Object.fromEntries(tenants.resolveCasinoBySlug('rake-club').liveTables
    .map((table) => [table.id, [table.rake_percent, table.rake_cap]]));
  assert.deepEqual(rake, { running: [5, 300], waiting: [3, 200] });
});

test('the server gives Club casino cards the rake of the tables it is running', () => {
  const index = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.ok(/createTenantSubdomains\(\{ db, liveTableRake: \(id\) => \{ const table = LIVE_TABLES\.get\(id\)\?\.table;/.test(index));
});
