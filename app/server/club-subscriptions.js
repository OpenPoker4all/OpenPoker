// SPDX-License-Identifier: AGPL-3.0-only
// Tiered Club Subscription Passes (Bronze / Silver / Gold / VIP).
// Bundles OpenPlayers.live Club Access + Nervix World Salon Perks + fixed periodic
// virtual Club Chip allowance. Never promises cashout or monetary redemption.
import { randomUUID } from 'node:crypto';
import { refusePlayerChipSale } from './player-chip-sales.js';

const MAX_TIERS_PER_CLUB = 4;
const PERIODS = Object.freeze(['weekly', 'monthly']);
const DAY_MS = 86_400_000;

function fail(message, status = 400, code = 'club_subscription_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

function cleanText(val, label, max, min = 1) {
  if (typeof val !== 'string') fail(`${label} must be text.`);
  const out = val.trim();
  if (out.length < min || out.length > max || /[<>]/.test(out)) fail(`${label} must be ${min}–${max} safe characters.`);
  return out;
}

export function createClubSubscriptions({ db, clubs, playerSales = true, now = Date.now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS club_subscription_tiers (
      id TEXT PRIMARY KEY,
      organizer_id INTEGER NOT NULL REFERENCES users(id),
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      period TEXT NOT NULL CHECK(period IN ('weekly','monthly')),
      price_cents INTEGER NOT NULL CHECK(price_cents BETWEEN 100 AND 100000),
      included_club_chips INTEGER NOT NULL DEFAULT 0 CHECK(included_club_chips BETWEEN 0 AND 10000000),
      includes_world_salon INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(organizer_id, slug)
    );
    CREATE TABLE IF NOT EXISTS club_member_subscriptions (
      id TEXT PRIMARY KEY,
      tier_id TEXT NOT NULL REFERENCES club_subscription_tiers(id),
      organizer_id INTEGER NOT NULL REFERENCES users(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      payment_reference TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK(status IN ('active','expired','cancelled')),
      starts_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS club_member_subs_lookup ON club_member_subscriptions(organizer_id, user_id, expires_at DESC);
  `);

  const stamp = () => new Date(now()).toISOString();

  function listTiers(organizerId) {
    if (!Number.isSafeInteger(organizerId) || organizerId < 1) fail('Invalid organizerId.');
    return db.prepare(`SELECT id,organizer_id,slug,name,description,period,price_cents,included_club_chips,includes_world_salon,active,created_at,updated_at
      FROM club_subscription_tiers WHERE organizer_id=? AND active=1 ORDER BY price_cents ASC, name ASC`).all(organizerId)
      .map((row) => ({ ...row, included_club_chips: playerSales ? row.included_club_chips : 0, includes_world_salon: Boolean(row.includes_world_salon), active: Boolean(row.active), disclaimer: 'Virtual club access & entertainment pass; included Club Chips have no monetary redemption on OpenPlayers.live.' }));
  }

  function upsertTier({ organizerId, actorId, slug, name, description = '', period = 'monthly', priceCents, includedClubChips = 0, includesWorldSalon = true }) {
    if (!Number.isSafeInteger(organizerId) || organizerId < 1 || actorId !== organizerId) fail('Only the club owner can configure subscription tiers.', 403, 'owner_required');
    // Verify active organizer membership via clubs.profile
    clubs.profile(organizerId, organizerId);
    const cleanSlug = cleanText(slug, 'slug', 40).toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug)) fail('Tier slug accepts lowercase letters, digits, and hyphens.');
    const cleanName = cleanText(name, 'name', 60);
    const cleanDesc = cleanText(description, 'description', 400, 0);
    if (!PERIODS.includes(period)) fail('Period must be weekly or monthly.');
    if (!Number.isSafeInteger(priceCents) || priceCents < 100 || priceCents > 100_000) fail('Tier price must be $1.00 to $1,000.00 in USD cents.');
    if (!playerSales && includedClubChips > 0) refusePlayerChipSale('pass');
    if (!Number.isSafeInteger(includedClubChips) || includedClubChips < 0 || includedClubChips > 10_000_000) fail('Included Club Chips must be 0 to 10,000,000.');

    const existing = db.prepare('SELECT id FROM club_subscription_tiers WHERE organizer_id=? AND slug=?').get(organizerId, cleanSlug);
    if (!existing) {
      const count = db.prepare('SELECT COUNT(*) n FROM club_subscription_tiers WHERE organizer_id=? AND active=1').get(organizerId).n;
      if (count >= MAX_TIERS_PER_CLUB) fail(`A club may have at most ${MAX_TIERS_PER_CLUB} active subscription tiers.`, 409, 'tier_limit');
    }
    const id = existing ? existing.id : randomUUID();
    const ts = stamp();
    db.prepare(`INSERT INTO club_subscription_tiers(id,organizer_id,slug,name,description,period,price_cents,included_club_chips,includes_world_salon,active,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,1,?,?) ON CONFLICT(organizer_id,slug) DO UPDATE SET name=excluded.name,description=excluded.description,
      period=excluded.period,price_cents=excluded.price_cents,included_club_chips=excluded.included_club_chips,
      includes_world_salon=excluded.includes_world_salon,active=1,updated_at=excluded.updated_at`)
      .run(id, organizerId, cleanSlug, cleanName, cleanDesc, period, priceCents, includedClubChips, includesWorldSalon ? 1 : 0, ts, ts);
    return listTiers(organizerId).find((t) => t.id === id);
  }

  /** Activate a verified Club Subscription Pass (unlocks club membership + Nervix World salon). */
  function activateSubscription({ tierId, userId, paymentReference }) {
    if (!Number.isSafeInteger(userId) || userId < 1) fail('Invalid userId.');
    const ref = cleanText(paymentReference, 'paymentReference', 160);
    const tier = db.prepare('SELECT * FROM club_subscription_tiers WHERE id=? AND active=1').get(cleanText(tierId, 'tierId', 80));
    if (!tier) fail('Subscription tier not found.', 404, 'tier_not_found');
    if (tier.organizer_id === userId) fail('Organizers already own their club.', 409, 'owner_member');

    const prev = db.prepare('SELECT * FROM club_member_subscriptions WHERE payment_reference=?').get(ref);
    if (prev) {
      if (prev.tier_id !== tier.id || prev.user_id !== userId) fail('Payment reference belongs to another subscription.', 409, 'reference_conflict');
      return { ...prev, replayed: true };
    }
    const latest = db.prepare("SELECT expires_at FROM club_member_subscriptions WHERE organizer_id=? AND user_id=? AND status='active' AND expires_at>? ORDER BY expires_at DESC LIMIT 1")
      .get(tier.organizer_id, userId, stamp());
    const startMs = latest ? Date.parse(latest.expires_at) : now();
    const durationMs = tier.period === 'weekly' ? 7 * DAY_MS : 30 * DAY_MS;
    const startsAt = new Date(startMs).toISOString();
    const expiresAt = new Date(startMs + durationMs).toISOString();
    const id = randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare("INSERT INTO club_member_subscriptions(id,tier_id,organizer_id,user_id,payment_reference,status,starts_at,expires_at,created_at) VALUES (?,?,?,?,?,'active',?,?,?)")
        .run(id, tier.id, tier.organizer_id, userId, ref, startsAt, expiresAt, stamp());
      clubs.approvePaid({ organizerId: tier.organizer_id, userId });
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { ...db.prepare('SELECT * FROM club_member_subscriptions WHERE id=?').get(id), replayed: false };
  }

  function activeSubscription(organizerId, userId) {
    const row = db.prepare(`SELECT s.*, t.name tier_name, t.slug tier_slug, t.includes_world_salon
      FROM club_member_subscriptions s JOIN club_subscription_tiers t ON t.id = s.tier_id
      WHERE s.organizer_id=? AND s.user_id=? AND s.status='active' AND s.expires_at>? ORDER BY s.expires_at DESC LIMIT 1`)
      .get(organizerId, userId, stamp());
    return row ? { ...row, includes_world_salon: Boolean(row.includes_world_salon) } : null;
  }

  return { listTiers, upsertTier, activateSubscription, activeSubscription };
}
