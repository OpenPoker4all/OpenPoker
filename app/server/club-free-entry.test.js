// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createTenantSubdomains } from './tenant-subdomains.js';

const DAY = 86_400_000;
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,login TEXT,nick TEXT,avatar TEXT,country TEXT,banned INTEGER DEFAULT 0,deleted_at TEXT,email TEXT);
    INSERT INTO users VALUES (1,'host','Host','','RO',0,NULL,''),(2,'other','Other','','US',0,NULL,''),(3,'player','Player','','GB',0,NULL,''),(4,'friend','Friend','','CA',0,NULL,'');
    CREATE TABLE organizer_billing_memberships(user_id INTEGER,role TEXT,active INTEGER,expires_at TEXT,PRIMARY KEY(user_id,role));
    INSERT INTO organizer_billing_memberships VALUES (1,'organizer',1,'2026-03-01T00:00:00.000Z'),(2,'organizer',1,'2026-03-01T00:00:00.000Z');
    CREATE TABLE tables(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER);
    CREATE TABLE hands(id INTEGER PRIMARY KEY,table_id TEXT,created_at TEXT);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER,start_at TEXT,entrants INTEGER,status TEXT);
    CREATE TABLE organizer_chip_journals(id INTEGER PRIMARY KEY,organizer_id INTEGER,kind TEXT,amount INTEGER,created_at TEXT);
    CREATE TABLE notification_reads(user_id INTEGER NOT NULL,item_key TEXT NOT NULL,PRIMARY KEY(user_id,item_key));
  `);
  let time = Date.parse('2026-02-01T00:00:00.000Z');
  return { db, clubs: createOrganizerClubs({ db, now: () => time }), advance: (ms) => { time += ms; } };
}

test('a Club with no saved profile is free, so a player can ask to join', () => {
  const { clubs } = fixture();
  assert.equal(clubs.profile(1, 3).entryFeeCents, 0);
  assert.equal(clubs.directory().clubs.find((club) => club.ownerId === 1).entryFeeCents, 0);
  assert.deepEqual(clubs.requestJoin({ organizerId: 1, userId: 3 }), { status: 'pending' });
});

test('saving a profile without a fee makes the Club free; a saved fee is kept exactly', () => {
  const { clubs, db } = fixture();
  assert.equal(clubs.updateProfile({ ownerId: 1, actorId: 1, name: 'Free Club' }).entryFeeCents, 0);
  assert.equal(clubs.updateProfile({ ownerId: 2, actorId: 2, name: 'Paid Club', entryFeeCents: 125 }).entryFeeCents, 125);
  assert.equal(clubs.profile(2, 3).entryFeeCents, 125);
  assert.throws(() => clubs.requestJoin({ organizerId: 2, userId: 3 }), (e) => e.code === 'payment_required');
  // A row written without a fee (as older code paths might) starts free in a new database.
  db.prepare("INSERT INTO organizer_club_profiles(owner_id,name,created_at,updated_at) VALUES(3,'Bare','x','x')").run();
  assert.equal(db.prepare('SELECT entry_fee_cents fee FROM organizer_club_profiles WHERE owner_id=3').get().fee, 0);
});

test('admin provisioning and both owner forms start a new Club at $0', () => {
  assert.match(read('server/admin-provisioning.js'), /const DEFAULT_ENTRY_FEE_CENTS = 0;/);
  assert.match(read('src/pages/Admin.tsx'), /description: '', entryFee: '0\.00', nervixpayMerchantId/);
  const page = read('src/pages/Organizers.tsx');
  assert.match(page, /useState\(\{ name: '', description: '', entryFeeCents: 0(?:, freeWeekEnabled: false)? \}\)/);
  assert.doesNotMatch(page, /The default is \$1/);
  assert.match(page, /New Clubs start free/);
});

test('a player learns that the owner approved or declined the request', () => {
  const f = fixture();
  f.clubs.updateProfile({ ownerId: 1, actorId: 1, name: 'Free Club', entryFeeCents: 0 });
  f.clubs.requestJoin({ organizerId: 1, userId: 3 });
  f.clubs.requestJoin({ organizerId: 1, userId: 4 });
  assert.deepEqual(f.clubs.outcomeNotices(3), [], 'a waiting request is not news yet');
  f.advance(1000); f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve' });
  f.advance(1000); f.clubs.respond({ organizerId: 1, actorId: 1, userId: 4, decision: 'reject' });
  const [approved] = f.clubs.outcomeNotices(3);
  assert.equal(approved.kind, 'club');
  assert.equal(approved.title, 'You are now a member of Free Club');
  assert.equal(approved.link, '/organizers?club=1');
  assert.match(approved.key, /^club:1:approved:/);
  const [declined] = f.clubs.outcomeNotices(4);
  assert.equal(declined.title, 'Free Club declined your request to join');
  assert.equal(declined.link, '/organizers?club=1');
  assert.notEqual(declined.key, approved.key);
  // A new decision is a new notice; old news fades after two weeks; leaving is not news.
  f.advance(15 * DAY); assert.deepEqual(f.clubs.outcomeNotices(4), []);
  f.clubs.leave({ organizerId: 1, userId: 3 }); assert.deepEqual(f.clubs.outcomeNotices(3), []);
});

test('the Club dialog shows money panels only to people with a stake and states a declined request', () => {
  const page = read('src/pages/Organizers.tsx');
  assert.match(page, /<OrganizerFunding [^>]*hideWhenEmpty=\{!isOwner && !isMember\}/);
  assert.match(page, /<OrganizerCashOut [^>]*hideWhenEmpty=\{!isMember\}/);
  assert.match(page, /selected\.membershipStatus === 'rejected' && <p>The Organizer declined your last request\. You can ask again after 24 hours\.<\/p>/);
  const funding = read('src/components/OrganizerFunding.tsx');
  assert.match(funding, /if \(hideWhenEmpty && !error && !hasStake\) return null;/);
  const cashOut = read('src/components/OrganizerCashOut.tsx');
  // A confirmed reservation stays visible while the balance reloads or needs a retry.
  assert.match(cashOut, /if \(hideWhenEmpty && !busy && !notice && !error && !\(balance > 0 \|\| rows\.length\)\) return null;/);
});

test('a free Club leads with the free request and shows one error', () => {
  const page = read('src/pages/Organizers.tsx');
  const join = page.slice(page.indexOf('className="org-join"'), page.indexOf(') : null;', page.indexOf('className="org-join"')));
  assert.doesNotMatch(join, /\{error && <p role="alert">/);
  const free = join.slice(join.indexOf("selected.entryFeeCents === 0 ?"), join.indexOf("selected.membershipStatus === 'pending' ? <p>Your request to join is waiting"));
  assert.ok(free.indexOf('Request to join for free') < free.indexOf('<details className="org-optional"'));
  assert.match(free, /<details className="org-optional"[^>]*><summary>Optional verified membership · 1 USDC<\/summary>/);
  assert.equal((free.match(/className="org-primary"/g) || []).length, 1, 'one primary action');
});

test('owners see how many people are waiting', () => {
  assert.match(read('src/pages/Organizers.tsx'), /<h3>Requests to join\{pendingCount > 0 && <span className="org-count">\{pendingCount\}<\/span>\}<\/h3>/);
  assert.match(read('src/components/OrganizerClubHome.tsx'), /<h3>Member requests\{pendingCount > 0 && <span className="org-count">\{pendingCount\}<\/span>\}<\/h3>/);
  assert.match(read('src/organizers.css'), /\.org-count \{/);
});

test("a Club's own site quotes the same fee as the Club dialog: free with no saved profile, a saved fee kept", () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE organizer_billing_memberships(user_id INTEGER, role TEXT, active INTEGER, expires_at TEXT, PRIMARY KEY(user_id, role));
    CREATE TABLE organizer_club_profiles(owner_id INTEGER PRIMARY KEY, name TEXT, description TEXT, entry_fee_cents INTEGER);
    INSERT INTO users VALUES (1, 'Host', '', 'RO', 0, NULL), (2, 'Paid', '', 'RO', 0, NULL);
    INSERT INTO organizer_billing_memberships VALUES (1, 'organizer', 1, '2099-01-01T00:00:00Z'), (2, 'organizer', 1, '2099-01-01T00:00:00Z');
    INSERT INTO organizer_club_profiles VALUES (2, 'Paid Club', '', 250);
  `);
  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live' });
  const free = tenants.ensureClubSlug(1, 'Host Club');
  const paid = tenants.ensureClubSlug(2, 'Paid Club');
  assert.equal(tenants.resolveCasinoBySlug(free).entryFeeCents, 0);
  assert.equal(tenants.resolveCasinoBySlug(paid).entryFeeCents, 250);
});

test('an approval notice carries the time of the approval and fades two weeks after it, even when request times run ahead of the clock', () => {
  const f = fixture();
  f.clubs.updateProfile({ ownerId: 1, actorId: 1, name: 'Free Club', entryFeeCents: 0 });
  f.clubs.requestJoin({ organizerId: 1, userId: 3 });
  // The clock is set back an hour. Request times keep going forward, so the next one runs an hour ahead of it.
  f.advance(-3_600_000);
  f.clubs.leave({ organizerId: 1, userId: 3 });
  f.clubs.requestJoin({ organizerId: 1, userId: 3 });
  f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve' });
  const approvedAt = new Date(Date.parse('2026-02-01T00:00:00.000Z') - 3_600_000).toISOString();
  assert.equal(f.clubs.outcomeNotices(3)[0].created_at, approvedAt);
  f.advance(14 * DAY + 1);
  assert.deepEqual(f.clubs.outcomeNotices(3), [], 'two weeks after the approval it is old news');
});

test('a profile save that leaves the fee out keeps the saved fee, and a free fee can still be set', () => {
  const { clubs } = fixture();
  clubs.updateProfile({ ownerId: 2, actorId: 2, name: 'Paid Club', entryFeeCents: 125 });
  assert.equal(clubs.updateProfile({ ownerId: 2, actorId: 2, name: 'Renamed Club' }).entryFeeCents, 125, 'renaming does not make a paid Club free');
  assert.equal(clubs.profile(2, 3).name, 'Renamed Club');
  assert.equal(clubs.updateProfile({ ownerId: 2, actorId: 2, name: 'Renamed Club', entryFeeCents: 0 }).entryFeeCents, 0, 'an explicit free fee is saved');
  assert.equal(clubs.updateProfile({ ownerId: 2, actorId: 2, name: 'Renamed Club' }).entryFeeCents, 0);
});

test('requests still waiting are listed first and counted apart from the page of members', () => {
  const { clubs, advance } = fixture();
  assert.deepEqual(clubs.requestJoin({ organizerId: 1, userId: 3 }), { status: 'pending' });
  advance(60_000);
  assert.deepEqual(clubs.requestJoin({ organizerId: 1, userId: 4 }), { status: 'pending' });
  advance(60_000);
  clubs.respond({ organizerId: 1, actorId: 1, userId: 4, decision: 'approve' });
  // The newest row is an approved member: the request that still waits comes before it.
  assert.deepEqual(clubs.members({ organizerId: 1, actorId: 1 }).map((row) => [row.userId, row.status]), [[3, 'pending'], [4, 'approved']]);
  assert.deepEqual(clubs.members({ organizerId: 1, actorId: 1, limit: 1 }).map((row) => row.userId), [3], 'a short page still shows it');
  assert.equal(clubs.pendingCount({ organizerId: 1, actorId: 1 }), 1);
  assert.throws(() => clubs.pendingCount({ organizerId: 1, actorId: 3 }), (e) => e.code === 'owner_required');
  const panel = read('src/components/OrganizerClubHome.tsx');
  assert.match(panel, /setRequests\(reqs\.requests\); setPendingCount\(reqs\.pending\);/);
  assert.doesNotMatch(panel, /const pendingCount = requests\.filter/);
  assert.match(read('server/index.js'), /pending:organizerClubs\.pendingCount\(\{organizerId:actor\.id,actorId:actor\.id\}\)/);
});

test('an unread Club answer is never hidden behind 20 answers the player already read', () => {
  const f = fixture();
  const rows = f.db.prepare("INSERT INTO users VALUES (?,?,?,'','RO',0,NULL,'')");
  const member = f.db.prepare("INSERT INTO organizer_club_members VALUES(?,3,'approved','',?,?)");
  f.clubs.outcomeNotices(3); // creates the Club tables
  // 22 Clubs answered player 3: the oldest answer is unread, the 21 newer ones are read.
  for (let n = 0; n < 22; n += 1) {
    const owner = 100 + n, at = new Date(Date.parse('2026-01-31T00:00:00.000Z') + n * 60_000).toISOString();
    rows.run(owner, `host${n}`, `Host ${n}`); member.run(owner, at, at);
    if (n > 0) f.db.prepare('INSERT INTO notification_reads VALUES(3,?)').run(`club:${owner}:approved:${at}`);
  }
  const notices = f.clubs.outcomeNotices(3);
  assert.equal(notices.length, 20, 'the feed still takes at most 20 answers');
  assert.equal(notices[0].link, '/organizers?club=100', 'the unread answer comes first, however old it is');
  assert.match(notices[0].key, /^club:100:approved:2026-01-31T00:00:00\.000Z$/, 'the key is the one the feed marks as read');
  assert.equal(notices[1].link, '/organizers?club=121', 'answers already read follow, newest first');
});
