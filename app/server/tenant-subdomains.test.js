// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  normalizeSlug,
  validateClubSlug,
  parseTenantHost,
  isAllowedTenantHost,
  createTenantSubdomains,
} from './tenant-subdomains.js';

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
    INSERT INTO users VALUES (1, 'Dan', '', 'RO', 0, NULL), (2, 'Alex', '', 'RO', 0, NULL);
    INSERT INTO organizer_billing_memberships VALUES (1, 'organizer', 1, '2099-01-01T00:00:00Z');
    INSERT INTO organizer_club_profiles VALUES (1, 'Dan Royal Club', 'Nightly poker room', 0);
  `);

  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live' });
  const slug1 = tenants.ensureClubSlug(1, 'Dan Royal Club');
  assert.equal(slug1, 'dan-royal-club');

  // Second organizer with same name automatically gets a unique suffix.
  const slug2 = tenants.ensureClubSlug(2, 'Dan Royal Club');
  assert.equal(slug2, 'dan-royal-club-2');

  // Active organizer resolves as live casino.
  const live = tenants.resolveCasinoBySlug('dan-royal-club');
  assert.equal(live.active, true);
  assert.equal(live.url, 'https://dan-royal-club.openplayers.live');
  assert.equal(live.name, 'Dan Royal Club');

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
