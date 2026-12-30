// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAdminOrganizersRoutes } from './admin-organizers.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { createOrganizerChips } from './organizer-chips.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createTenantSubdomains } from './tenant-subdomains.js';
import { initSundayCrown } from './sunday-crown.js';

function makeHarness(t, initialIso = '2026-12-10T12:00:00.000Z') {
  let nowMs = Date.parse(initialIso);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nick TEXT NOT NULL,
      email TEXT DEFAULT '', avatar TEXT DEFAULT '', banned INTEGER DEFAULT 0,
      chat_muted INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0, balance INTEGER DEFAULT 0,
      play_chips INTEGER DEFAULT 0, tickets INTEGER DEFAULT 0, gems INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')), deleted_at TEXT
    );
    CREATE TABLE audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE tables (
      id TEXT PRIMARY KEY, name TEXT, game TEXT, sb INTEGER DEFAULT 10, bb INTEGER DEFAULT 20,
      seats INTEGER DEFAULT 6, owner_id INTEGER, private INTEGER DEFAULT 0, play_money INTEGER DEFAULT 0,
      chip_economy INTEGER DEFAULT 0, sort INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1
    );
    CREATE TABLE tournaments (
      id TEXT PRIMARY KEY, name TEXT, game TEXT DEFAULT 'holdem', buyin INTEGER DEFAULT 0,
      fee INTEGER DEFAULT 0, gtd INTEGER DEFAULT 0, starting_stack INTEGER DEFAULT 1000,
      blind_speed INTEGER DEFAULT 8, late_reg INTEGER DEFAULT 0, entrants INTEGER DEFAULT 0,
      start_at TEXT, status TEXT DEFAULT 'registering', format TEXT DEFAULT 'NLH',
      owner_id INTEGER, private INTEGER DEFAULT 0, play_money INTEGER DEFAULT 0,
      chip_economy INTEGER DEFAULT 0, max_players INTEGER, enabled INTEGER DEFAULT 1
    );
    CREATE TABLE hands (
      id INTEGER PRIMARY KEY AUTOINCREMENT, hand_id TEXT, hand_no INTEGER, table_id TEXT,
      table_name TEXT, game TEXT, board TEXT, pot INTEGER, players TEXT, result TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    INSERT INTO users (id, login, nick, email, is_admin) VALUES
      (1, 'admin', 'Owner Admin', 'owner@openplayers.live', 1),
      (2, 'org_alpha', 'Alpha Club Host', 'alpha@club.test', 0),
      (3, 'org_beta', 'Beta Expired', 'beta@club.test', 0),
      (4, 'player_one', 'Player One', 'p1@club.test', 0),
      (5, 'player_two', 'Player Two', 'p2@club.test', 0);
  `);

  const billing = createOrganizerBilling({ db, now: () => nowMs, mode: 'enforce' });
  const organizerChips = createOrganizerChips({ db, now: () => nowMs });
  const organizerClubs = createOrganizerClubs({ db, now: () => nowMs });
  const tenantSubdomains = createTenantSubdomains({ db, now: () => nowMs });
  initSundayCrown(db);

  // Give org_alpha an active organizer membership + club + slug, org_beta an expired one
  const futureIso = new Date(nowMs + 10 * 86_400_000).toISOString();
  const pastIso = new Date(nowMs - 5 * 86_400_000).toISOString();
  db.prepare("INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at) VALUES (2, 'organizer', 1, ?)").run(futureIso);
  db.prepare("INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at) VALUES (3, 'organizer', 1, ?)").run(pastIso);
  db.prepare('INSERT INTO organizer_auto_renewals (user_id, due_at, price_cents) VALUES (2, ?, 900)').run(futureIso);
  db.prepare("INSERT INTO organizer_club_profiles (owner_id, name, description, entry_fee_cents, created_at, updated_at) VALUES (2, 'Alpha Lounge', 'Welcome', 200, ?, ?)").run(initialIso, initialIso);
  tenantSubdomains.ensureClubSlug(2, 'Alpha Lounge');
  db.prepare("INSERT INTO organizer_club_members (organizer_id, user_id, status, message, created_at, updated_at) VALUES (2, 4, 'pending', 'Let me in', ?, ?)").run(initialIso, initialIso);

  let lastRes = null;
  const json = (res, status, data) => { lastRes = { status, data }; res.status = status; res.data = data; };
  const adminActor = { id: 1, login: 'admin', nick: 'Owner Admin', is_admin: 1 };
  const handler = createAdminOrganizersRoutes({
    db,
    billing,
    organizerClubs,
    organizerChips,
    tenantSubdomains,
    nervixPayConnections: null,
    publishSundayCrowns: () => {},
    enableSundayCrown: null,
    liveTables: new Map(),
    json,
    requireAdmin: (req, res) => (req.admin === false ? (json(res, 403, { error: 'forbidden' }), null) : adminActor),
    readBody: async (req) => req.body || {},
    now: () => nowMs,
  });

  async function call(method, path, body = undefined, opts = {}) {
    lastRes = null;
    const req = { method, body, ...opts };
    const res = {};
    const url = new URL(`http://127.0.0.1${path}`);
    const handled = await handler(req, res, url);
    return { handled, status: lastRes?.status ?? res.status, data: lastRes?.data ?? res.data };
  }

  return {
    db,
    billing,
    call,
    tenantSubdomains,
    advanceDays: (days) => { nowMs += days * 86_400_000; },
    getNow: () => nowMs,
  };
}

test('admin organizers directory filters by status and search, and returns 360 dossier', async (t) => {
  const h = makeHarness(t);

  const all = await h.call('GET', '/api/admin/organizers');
  assert.equal(all.status, 200);
  assert.equal(all.data.organizers.length, 2);
  // org_alpha has 1 pending member so sorts first by attention
  assert.equal(all.data.organizers[0].userId, 2);
  assert.equal(all.data.organizers[0].counts.pending, 1);
  assert.equal(all.data.organizers[0].club.slug, 'alpha-lounge');

  const activeOnly = await h.call('GET', '/api/admin/organizers?status=active');
  assert.equal(activeOnly.data.organizers.length, 1);
  assert.equal(activeOnly.data.organizers[0].userId, 2);

  const expiredOnly = await h.call('GET', '/api/admin/organizers?status=expired');
  assert.equal(expiredOnly.data.organizers.length, 1);
  assert.equal(expiredOnly.data.organizers[0].userId, 3);

  const searchSlug = await h.call('GET', '/api/admin/organizers?q=alpha-lounge');
  assert.equal(searchSlug.data.organizers.length, 1);
  assert.equal(searchSlug.data.organizers[0].userId, 2);

  const detail = await h.call('GET', '/api/admin/organizers/2');
  assert.equal(detail.status, 200);
  assert.equal(detail.data.organizer.club.name, 'Alpha Lounge');
  assert.equal(detail.data.members.length, 1);
  assert.equal(detail.data.members[0].login, 'player_one');

  // POST /api/admin/organizers must defer to admin-provisioning.js
  const deferred = await h.call('POST', '/api/admin/organizers', { login: 'new' });
  assert.equal(deferred.handled, false);
});

test('admin organizer membership actions grant, extend, disable auto-renew, and suspend with audit', async (t) => {
  const h = makeHarness(t);

  // Grant membership to player_two (user 5)
  const granted = await h.call('POST', '/api/admin/organizers/5/membership', {
    action: 'grant',
    days: 30,
    reason: 'Onboarding trial organizer',
  });
  assert.equal(granted.status, 200);
  assert.equal(granted.data.active, true);

  // Extend org_alpha membership by 15 days
  const beforeExp = Date.parse(h.db.prepare("SELECT expires_at FROM organizer_billing_memberships WHERE user_id = 2 AND role = 'organizer'").get().expires_at);
  const extended = await h.call('POST', '/api/admin/organizers/2/membership', {
    action: 'extend',
    days: 15,
    reason: 'Downtime compensation',
  });
  assert.equal(extended.status, 200);
  assert.equal(Date.parse(extended.data.expiresAt), beforeExp + 15 * 86_400_000);

  // Disable auto-renew on org_alpha
  const noAuto = await h.call('POST', '/api/admin/organizers/2/membership', {
    action: 'disable_autorenew',
    reason: 'User asked to stop renewals',
  });
  assert.equal(noAuto.status, 200);
  assert.equal(noAuto.data.active, true);
  assert.equal(h.db.prepare('SELECT 1 FROM organizer_auto_renewals WHERE user_id = 2').get(), undefined);

  // Suspend org_alpha
  const suspended = await h.call('POST', '/api/admin/organizers/2/membership', {
    action: 'suspend',
    reason: 'Compliance review hold',
  });
  assert.equal(suspended.status, 200);
  assert.equal(suspended.data.active, false);

  const logs = h.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin_organizer_membership'").get();
  assert.equal(logs.n, 4);
});

for (const action of ['extend', 'grant']) {
  test(`days an admin adds with ${action} keep automatic renewal, which charges once at the new end`, async (t) => {
    const h = makeHarness(t);
    h.billing.credit({ userId: 2, amountCents: 1800, reference: 'renewal-funds', actor: 1 });
    const added = await h.call('POST', '/api/admin/organizers/2/membership', { action, days: 15, reason: 'Downtime compensation' });
    assert.equal(added.status, 200);

    h.advanceDays(10); // the end date before the extra days
    h.billing.renewDue();
    assert.equal(h.billing.account(2).organizer_auto_renew, true);
    assert.equal(h.billing.account(2).balance_cents, 1800, 'nothing is charged before the new end');

    h.advanceDays(action === 'extend' ? 15 : 5);
    h.billing.renewDue();
    h.billing.renewDue();
    assert.equal(h.billing.account(2).memberships.organizer.active, true);
    assert.equal(h.billing.account(2).balance_cents, 900);
  });
}

test('days an admin grants never bring a renewal charge forward or revive one that lapsed', async (t) => {
  const h = makeHarness(t);
  h.billing.credit({ userId: 2, amountCents: 1800, reference: 'renewal-funds', actor: 1 });
  const due = () => h.db.prepare('SELECT due_at FROM organizer_auto_renewals WHERE user_id = 2').get()?.due_at;
  const before = due();
  await h.call('POST', '/api/admin/organizers/2/membership', { action: 'grant', days: 3, reason: 'Shorter term' });
  assert.equal(due(), before);

  h.advanceDays(12);
  await h.call('POST', '/api/admin/organizers/2/membership', { action: 'extend', days: 15, reason: 'Came back later' });
  h.billing.renewDue();
  assert.equal(h.billing.account(2).organizer_auto_renew, false);
  assert.equal(h.billing.account(2).balance_cents, 1800);
});

test('admin club profile update rescues subdomain slug bypassing 7-day cooldown and manages members + Sunday Crown', async (t) => {
  const h = makeHarness(t);

  // Organizer consumes their 7-day cooldown rename
  h.tenantSubdomains.setClubSlug({ ownerId: 2, actorId: 2, slug: 'alpha-typo' });
  assert.throws(() => h.tenantSubdomains.setClubSlug({ ownerId: 2, actorId: 2, slug: 'alpha-vip' }), { code: 'SLUG_RENAME_COOLDOWN' });

  // Super Admin rescues the typo slug immediately without waiting 7 days
  const rescued = await h.call('POST', '/api/admin/organizers/2/club', {
    name: 'Alpha VIP Club',
    entryFeeCents: 500,
    chipUnit: 'EUR',
    chipUnitNote: '1 EUR eq',
    slug: 'alpha-vip',
    reason: 'Rescue typo slug after user rename',
  });
  assert.equal(rescued.status, 200);
  assert.equal(rescued.data.organizer.club.name, 'Alpha VIP Club');
  assert.equal(rescued.data.organizer.club.entryFeeCents, 500);
  assert.equal(rescued.data.organizer.club.chipUnit, 'EUR');
  assert.equal(rescued.data.organizer.club.slug, 'alpha-vip');

  // Approve, reject, remove member
  const appRes = await h.call('POST', '/api/admin/organizers/2/members/4', { decision: 'approve', reason: 'Manual KYC verified' });
  assert.equal(appRes.status, 200);
  assert.equal(h.db.prepare('SELECT status FROM organizer_club_members WHERE organizer_id = 2 AND user_id = 4').get().status, 'approved');

  const remRes = await h.call('POST', '/api/admin/organizers/2/members/4', { decision: 'remove', reason: 'Left club' });
  assert.equal(remRes.status, 200);
  assert.equal(h.db.prepare('SELECT 1 FROM organizer_club_members WHERE organizer_id = 2 AND user_id = 4').get(), undefined);

  // Sunday Crown toggle
  const crownOn = await h.call('POST', '/api/admin/organizers/2/sunday-crown', {
    enabled: true,
    firstSunday: '2026-12-13',
    reason: 'Activate weekly flagship',
  });
  assert.equal(crownOn.status, 200);
  assert.equal(crownOn.data.series.enabled, 1);

  const crownOff = await h.call('POST', '/api/admin/organizers/2/sunday-crown', {
    enabled: false,
    reason: 'Pause Sunday Crown series',
  });
  assert.equal(crownOff.status, 200);
  assert.equal(crownOff.data.series.enabled, 0);
  assert.equal(h.db.prepare('SELECT enabled FROM sunday_crown_series WHERE owner_id = 2').get().enabled, 0);
});

test('a club shows its money by month and how it is doing', async (t) => {
  const h = makeHarness(t);
  h.db.prepare("INSERT INTO organizer_billing_ledger (user_id, kind, amount_cents, reference, created_at) VALUES (2, 'credit_topup', 2000, 'a', '2026-12-01T00:00:00.000Z'), (2, 'membership', -900, 'b', '2026-12-02T00:00:00.000Z')").run();
  const { data } = await h.call('GET', '/api/admin/organizers/2');
  assert.deepEqual(data.money.service, [{ month: '2026-12', in: 2000, out: 900 }]);
  assert.equal(data.organizer.health.level, 'watch');
  assert.ok(data.organizer.health.warnings.some(({ code, count }) => code === 'members_waiting' && count === 1));
  h.advanceDays(5);
  const soon = (await h.call('GET', '/api/admin/organizers/2')).data.organizer.health;
  assert.equal(soon.level, 'risk', 'the renewal has no money behind it');
});
