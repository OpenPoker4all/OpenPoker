// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  BRANDED_TAG_PATTERNS,
  brandClubHtml,
  clubShortName,
  clubSiteMeta,
  clubSiteResponses,
  clubWebManifest,
} from './club-site-branding.js';
import { createTenantSubdomains } from './tenant-subdomains.js';
import { startServer, writeFixture } from './test-helpers.js';

const appDir = path.resolve(import.meta.dirname, '..');
const indexHtml = readFileSync(path.join(appDir, 'index.html'), 'utf8');
const baseManifest = JSON.parse(readFileSync(path.join(appDir, 'public/manifest.webmanifest'), 'utf8'));
const site = {
  slug: 'golden-aces',
  name: 'Golden Aces Club',
  description: 'Friday night Hold’em with friends from Cluj.',
  ownerNick: 'Andrei',
  url: 'https://golden-aces.openplayers.live',
};

test('every tag a club link rebrands is present once in index.html', () => {
  for (const pattern of BRANDED_TAG_PATTERNS) {
    assert.equal(indexHtml.match(new RegExp(pattern, 'g'))?.length, 1, `index.html must contain ${pattern} exactly once`);
  }
});

test("a club's link shows the club in the tab, the link preview and the iPhone icon label", () => {
  const page = brandClubHtml(indexHtml, site);
  assert.match(page, /<title>Golden Aces Club · Poker club<\/title>/);
  assert.match(page, /<meta property="og:title" content="Golden Aces Club · Poker club"/);
  assert.match(page, /<meta name="twitter:title" content="Golden Aces Club · Poker club"/);
  assert.match(page, /<meta property="og:url" content="https:\/\/golden-aces\.openplayers\.live"/);
  assert.match(page, /<meta name="description" content="Friday night Hold’em with friends from Cluj\."/);
  assert.match(page, /<meta property="og:description" content="Friday night Hold’em with friends from Cluj\."/);
  assert.match(page, /<meta name="apple-mobile-web-app-title" content="Golden Aces"/);
  assert.doesNotMatch(page, /Community poker and organizer services/, 'no platform title is left in the preview');
  assert.match(page, /og-card\.jpg/, 'the preview keeps its picture');
});

test('club names and descriptions are escaped, and "$" is never a replacement pattern', () => {
  const page = brandClubHtml(indexHtml, { ...site, name: '<b>"Aces" & $1 $&', description: "It's <script>" });
  assert.match(page, /<title>&lt;b&gt;&quot;Aces&quot; &amp; \$1 \$&amp; · Poker club<\/title>/);
  assert.match(page, /content="It&#39;s &lt;script&gt;"/);
  assert.doesNotMatch(page, /<script>"/);
});

test('a club without a description gets one that names its host, and long text is shortened', () => {
  assert.match(clubSiteMeta({ ...site, description: '' }).description, /^Join Golden Aces Club, hosted by Andrei:/);
  const long = clubSiteMeta({ ...site, description: 'word '.repeat(80) }).description;
  assert.ok(long.length <= 200, `description is ${long.length} characters`);
  assert.match(long, /word…$/);
});

test('the home-screen label drops a trailing "Club" and keeps whole words', () => {
  assert.equal(clubShortName('Golden Aces Club'), 'Golden Aces');
  assert.equal(clubShortName("Player's Poker Club"), "Player's");
  assert.equal(clubShortName('Club'), 'Club');
  assert.equal(clubShortName('Supercalifragilistic'), 'Supercalifra');
  // Cuts fall between whole characters: an emoji is kept whole or left out, never split in half.
  assert.equal(clubShortName('ABCDEFGHIJK😀 Club'), 'ABCDEFGHIJK');
  assert.equal(clubShortName('ABCDEFGHIJ😀 Club'), 'ABCDEFGHIJ😀');
  assert.equal(clubShortName('👨‍👩‍👧‍👦👨‍👩‍👧‍👦 Club'), '👨‍👩‍👧‍👦');
  const tonedFamily = '\u{1F468}\u{1F3FD}\u200D\u{1F469}\u{1F3FD}\u200D\u{1F467}\u{1F3FD}\u200D\u{1F466}\u{1F3FD}';
  assert.equal(tonedFamily.length, 19, 'one character, longer than the whole label');
  assert.equal(clubShortName(`${tonedFamily} Club`), '\u{1F468}', 'the label never exceeds twelve units');
  const emojiAtCut = clubSiteMeta({ ...site, description: `${'x'.repeat(198)}😀 and more` }).description;
  assert.equal(emojiAtCut, `${'x'.repeat(198)}…`);
  assert.ok(emojiAtCut.isWellFormed() && emojiAtCut.length <= 200);
  assert.equal(clubShortName('  Aces   Casino '), 'Aces');
});

test("the installed app is named after the club and opens on the club's page", () => {
  const manifest = clubWebManifest(baseManifest, site);
  assert.equal(manifest.name, 'Golden Aces Club');
  assert.equal(manifest.short_name, 'Golden Aces');
  assert.equal(manifest.start_url, '/#/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.id, '/');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.icons, baseManifest.icons, 'the install still has its 192 and 512 icons');
  assert.equal(baseManifest.name, 'OpenPlayers', 'the platform manifest is not changed');
});

test('club responses re-read a file only after a deploy replaces it', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'club-site-'));
  try {
    const index = path.join(dir, 'index.html');
    const manifestFile = path.join(dir, 'manifest.webmanifest');
    writeFileSync(index, indexHtml);
    writeFileSync(manifestFile, JSON.stringify(baseManifest));
    const responses = clubSiteResponses();
    const page = responses.page(index, site);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(page.headers['x-frame-options'], 'DENY');
    assert.match(page.body, /<title>Golden Aces Club/);
    const manifest = responses.manifest(manifestFile, site);
    assert.equal(manifest.headers['content-type'], 'application/manifest+json; charset=utf-8');
    assert.equal(JSON.parse(manifest.body).name, 'Golden Aces Club');

    writeFileSync(index, indexHtml.replace('<title>OpenPlayers</title>', '<title>Next release</title>'));
    utimesSync(index, new Date(), new Date(Date.now() + 5000));
    assert.match(responses.page(index, site).body, /<title>Golden Aces Club/, 'the new file is branded too');
    assert.doesNotMatch(responses.page(index, site).body, /Next release/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('describeClubSite names the club of a slug, and nothing for an unknown slug or a banned owner', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT, avatar TEXT, country TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE organizer_club_profiles(owner_id INTEGER PRIMARY KEY, name TEXT, description TEXT, entry_fee_cents INTEGER DEFAULT 100);
    CREATE TABLE organizer_billing_memberships(user_id INTEGER, role TEXT, active INTEGER, expires_at TEXT);
    INSERT INTO users VALUES (1, 'Dan', '', 'RO', 0, NULL), (2, 'Alex', '', 'RO', 0, NULL), (3, 'Gone', '', 'RO', 1, NULL), (4, 'Mira', '', 'RO', 0, NULL);
    INSERT INTO organizer_club_profiles VALUES (1, 'Dan Royal Club', 'Nightly poker room', 0), (4, 'Mira Club', 'Weekend freerolls', 0);
  `);
  db.prepare("INSERT INTO organizer_billing_memberships VALUES (1, 'organizer', 1, ?)").run(new Date(Date.now() + 86400000).toISOString());
  const tenants = createTenantSubdomains({ db, baseDomain: 'openplayers.live' });
  tenants.ensureClubSlug(1, 'Dan Royal Club');
  tenants.ensureClubSlug(2, 'Alex');
  tenants.ensureClubSlug(3, 'Gone');
  assert.deepEqual(tenants.describeClubSite('dan-royal-club'), {
    slug: 'dan-royal-club', name: 'Dan Royal Club', description: 'Nightly poker room', ownerNick: 'Dan',
    url: 'https://dan-royal-club.openplayers.live',
  });
  assert.equal(tenants.describeClubSite('alex').name, 'Alex Club', 'a club without a profile is named after its owner');
  assert.equal(tenants.describeClubSite('gone'), null);
  assert.equal(tenants.describeClubSite('nobody-here'), null);
  assert.equal(tenants.describeClubSite('Not A Slug!'), null);
  tenants.ensureClubSlug(4, 'Mira Club');
  assert.deepEqual(
    (({ name, description }) => ({ name, description }))(tenants.describeClubSite('mira-club')),
    { name: 'Mira Club', description: '' },
    'a paused club keeps its name but stops publishing its saved description',
  );
});

function getWithHost(base, route, host, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request(base + route, { method, headers: { host } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test("the server installs a club's own link as the club's app, and the main site as OpenPlayers", async () => {
  const server = await startServer();
  try {
    const owner = (await server.post('/api/auth/register', { body: { login: `aces${Date.now()}`, nick: 'Andrei', password: 'disposable-club-pass' } })).data;
    writeFixture(server.dataDir, (db) => {
      db.prepare("INSERT INTO organizer_billing_memberships(user_id,role,active,expires_at) VALUES(?,'organizer',1,?)")
        .run(owner.user.id, new Date(Date.now() + 86400000).toISOString());
    });
    assert.equal((await server.post('/api/organizers/me/profile', { token: owner.token, body: { name: 'Golden Aces Club', description: 'Friday night poker.', entryFeeCents: 0 } })).status, 200);
    assert.equal((await server.post('/api/organizers/me/slug', { token: owner.token, body: { slug: 'golden-aces' } })).status, 200);

    const club = await getWithHost(server.base, '/manifest.webmanifest', 'golden-aces.openplayers.live');
    assert.equal(club.status, 200);
    assert.match(club.headers['content-type'], /application\/manifest\+json/);
    assert.deepEqual(
      (({ name, short_name, start_url, description }) => ({ name, short_name, start_url, description }))(JSON.parse(club.body)),
      { name: 'Golden Aces Club', short_name: 'Golden Aces', start_url: '/#/', description: 'Friday night poker.' },
    );
    const head = await getWithHost(server.base, '/manifest.webmanifest', 'golden-aces.openplayers.live', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body, '');

    // The platform manifest is served from the build, which a test checkout may not have.
    for (const host of ['openplayers.live', 'nobody-here.openplayers.live']) {
      const other = await getWithHost(server.base, '/manifest.webmanifest', host);
      assert.doesNotMatch(other.body, /Golden Aces/, `${host} keeps the platform app`);
    }
  } finally {
    await server.stop();
  }
});

test('a paused club link does not publish its saved description, and a broken profile never takes other files offline', async () => {
  const server = await startServer();
  try {
    const owner = (await server.post('/api/auth/register', { body: { login: `pause${Date.now()}`, nick: 'Ioana', password: 'disposable-club-pass' } })).data;
    writeFixture(server.dataDir, (db) => {
      db.prepare("INSERT INTO organizer_billing_memberships(user_id,role,active,expires_at) VALUES(?,'organizer',1,?)")
        .run(owner.user.id, new Date(Date.now() + 86400000).toISOString());
    });
    assert.equal((await server.post('/api/organizers/me/profile', { token: owner.token, body: { name: 'Lucky Nines', description: 'Members-only Friday game.', entryFeeCents: 0 } })).status, 200);
    assert.equal((await server.post('/api/organizers/me/slug', { token: owner.token, body: { slug: 'lucky-nines' } })).status, 200);
    const description = async () => JSON.parse((await getWithHost(server.base, '/manifest.webmanifest', 'lucky-nines.openplayers.live')).body).description;
    assert.equal(await description(), 'Members-only Friday game.');

    writeFixture(server.dataDir, (db) => db.prepare('UPDATE organizer_billing_memberships SET active=0 WHERE user_id=?').run(owner.user.id));
    assert.doesNotMatch(await description(), /Members-only/, 'the paused casino stops publishing its saved description');

    // A profile that can no longer be read must not take down files that carry no branding.
    const platform = await getWithHost(server.base, '/sw.js', new URL(server.base).host);
    writeFixture(server.dataDir, (db) => db.exec('ALTER TABLE organizer_club_profiles RENAME COLUMN description TO description_unreadable'));
    const club = await getWithHost(server.base, '/sw.js', 'lucky-nines.openplayers.live');
    assert.equal(club.status, platform.status, 'the club link serves the same file as the platform');
  } finally {
    await server.stop();
  }
});
