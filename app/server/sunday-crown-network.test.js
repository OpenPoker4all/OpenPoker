// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb } from './test-helpers.js';
import { enableSundayCrown, publishSundayCrowns } from './sunday-crown.js';

async function organizer(srv, admin, login) {
  const { token, user } = (await srv.post('/api/auth/register', {
    body: { login, nick: login.replace('_', ' '), password: 'test-crown-network-' + login },
  })).data;
  await srv.post('/api/admin/marketplace/billing/credits', {
    token: admin, body: { userId: user.id, amountCents: 2000, reference: 'crown-network-' + login },
  });
  const sub = await srv.post('/api/marketplace/billing/subscribe', {
    token, body: { role: 'organizer', idempotencyKey: 'crown-network-sub-' + login },
  });
  assert.equal(sub.status, 200, JSON.stringify(sub.data));
  return { token, user };
}

test('the network lobby lists only published Sunday Crown editions of active Clubs', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  let db;
  try {
    const admin = await srv.login('admin', 'admin123');
    const upcoming = async () => (await srv.get('/api/sunday-crown/upcoming')).data.editions;
    assert.deepEqual(await upcoming(), []);

    const host = await organizer(srv, admin, 'crown_network');
    const quiet = await organizer(srv, admin, 'quiet_club');
    const hidden = await srv.post('/api/tournaments/host', {
      token: quiet.token, body: { name: 'Members only', economy: 'play_money', buyin: 0, fee: 0 },
    });
    assert.equal(hidden.status, 200);
    db = openFixtureDb(srv.dataDir);
    enableSundayCrown(db, host.user.id, '2020-01-05', Date.now());

    const [edition, ...rest] = await upcoming();
    assert.equal(rest.length, 0, 'private Club events and Clubs without the series stay off the network');
    assert.equal(edition.name, 'Sunday Crown');
    assert.equal(edition.status, 'registering');
    assert.equal(edition.entrants, 0);
    assert.equal(edition.maxPlayers, 100);
    assert.equal(new Date(edition.startAt).getUTCDay(), 0);
    assert.equal(typeof edition.clubInvite, 'string');
    assert.equal(edition.club.ownerId, host.user.id);
    assert.ok(edition.club.slug, 'the Club website slug is included');
    assert.match(edition.club.url, new RegExp('^https://' + edition.club.slug + '\\.'));
    assert.ok(edition.club.name);
    assert.deepEqual(Object.keys(edition).sort(), ['club', 'clubInvite', 'entrants', 'id', 'maxPlayers', 'name', 'registered', 'startAt', 'status']);
    assert.deepEqual(Object.keys(edition.club).sort(), ['name', 'ownerId', 'ownerNick', 'slug', 'url']);
    for (const secret of ['token', 'password', 'email', 'balance']) {
      assert.ok(!JSON.stringify(edition).toLowerCase().includes(secret), secret + ' must not leak');
    }

    // The invitation registers a guest exactly as the Club website does.
    const guest = (await srv.post('/api/auth/guest', { body: {} })).data.token;
    // The answer names the account its registration flags belong to.
    assert.equal((await srv.get('/api/sunday-crown/upcoming')).data.viewerId, null, 'signed-out answers name nobody');
    const guestId = (await srv.get('/api/me', { token: guest })).data.user.id;
    assert.equal((await srv.get('/api/sunday-crown/upcoming', { token: guest })).data.viewerId, guestId);
    const entry = await srv.post('/api/tournaments/' + edition.id + '/register', { token: guest, body: { invite: edition.clubInvite } });
    assert.equal(entry.status, 200, JSON.stringify(entry.data));
    assert.equal((await upcoming())[0].entrants, 1);
    assert.equal((await upcoming())[0].registered, false, 'anonymous visitors are never marked registered');
    assert.equal((await srv.get('/api/sunday-crown/upcoming', { token: guest })).data.editions[0].registered, true);
    const other = (await srv.post('/api/auth/guest', { body: {} })).data.token;
    assert.equal((await srv.get('/api/sunday-crown/upcoming', { token: other })).data.editions[0].registered, false);

    // A paused Club (lapsed subscription) and a switched-off series disappear from the network.
    db.prepare("UPDATE organizer_billing_memberships SET expires_at='2000-01-01T00:00:00.000Z' WHERE user_id=? AND role='organizer'").run(host.user.id);
    assert.deepEqual(await upcoming(), []);
    db.prepare("UPDATE organizer_billing_memberships SET expires_at='2999-01-01T00:00:00.000Z' WHERE user_id=? AND role='organizer'").run(host.user.id);
    assert.equal((await upcoming()).length, 1);
    db.prepare('UPDATE sunday_crown_series SET enabled=0 WHERE owner_id=?').run(host.user.id);
    assert.deepEqual(await upcoming(), []);
  } finally {
    db?.close();
    await srv.stop();
  }
});

test('stale editions never crowd the next Sunday Crown off the network', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  let db;
  try {
    const admin = await srv.login('admin', 'admin123');
    const host = await organizer(srv, admin, 'crowded_club');
    const second = await organizer(srv, admin, 'second_club');
    db = openFixtureDb(srv.dataDir);
    const WEEK = 7 * 24 * 3600 * 1000;
    const now = Date.now();
    // Six weekly editions that were published but never started, then the real next one.
    enableSundayCrown(db, host.user.id, '2020-01-05', now - 6 * WEEK);
    for (let week = 5; week >= 0; week -= 1) publishSundayCrowns(db, now - week * WEEK);
    const editions = () => db.prepare('SELECT tournament_id AS id,start_at FROM sunday_crown_events WHERE owner_id=? ORDER BY start_at').all(host.user.id);
    const all = editions();
    assert.ok(all.length >= 6, 'the fixture has stale editions ahead of the next one');
    const next = all.at(-1);
    assert.ok(Date.parse(next.start_at) > now);

    const upcoming = async () => (await srv.get('/api/sunday-crown/upcoming')).data.editions;
    assert.deepEqual((await upcoming()).map((e) => e.id), [next.id], 'past registering editions are not listed');

    // A final in progress is listed; one stuck "running" for days is not.
    const [stuck, live] = all.slice(0, 2);
    db.prepare("UPDATE tournaments SET status='running', start_at=? WHERE id=?").run(new Date(now - 3 * 24 * 3600 * 1000).toISOString(), stuck.id);
    db.prepare("UPDATE tournaments SET status='running', start_at=? WHERE id=?").run(new Date(now - 3600 * 1000).toISOString(), live.id);
    assert.deepEqual((await upcoming()).map((e) => [e.id, e.status]), [[next.id, 'registering'], [live.id, 'running']]);

    // Five finals in progress still leave room for the next open edition.
    for (const edition of all.slice(0, 5)) {
      db.prepare("UPDATE tournaments SET status='running', start_at=? WHERE id=?").run(new Date(now - 3600 * 1000).toISOString(), edition.id);
    }
    const crowded = await upcoming();
    assert.equal(crowded.length, 5);
    assert.deepEqual([crowded[0].id, crowded[0].status], [next.id, 'registering'], 'the open edition is listed before finals in progress');

    // Two active Clubs are both on the network; a banned owner's Club is not.
    enableSundayCrown(db, second.user.id, '2020-01-05', now);
    assert.equal(new Set((await upcoming()).map((e) => e.club.ownerId)).size, 2);
    db.prepare('UPDATE users SET banned=1 WHERE id=?').run(second.user.id);
    assert.ok((await upcoming()).every((e) => e.club.ownerId === host.user.id));
  } finally {
    db?.close();
    await srv.stop();
  }
});
