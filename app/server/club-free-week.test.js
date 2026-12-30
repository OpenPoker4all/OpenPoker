// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';
import { createClubFreeWeeks } from './club-free-week.js';

const DAY = 86_400_000;

test('new members of a paid club get one free week with a member\'s access, and nothing after it', async () => {
  const s = await startServer({ env: { GGPOKER_PAID_CLUB_ENTRY: 'on', GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  const db = new DatabaseSync(s.dataDir + '/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  let sock;
  try {
    db.exec(`INSERT INTO organizer_billing_memberships VALUES(2,'organizer',1,'2099-01-01');
      INSERT INTO organizer_club_profiles VALUES(2,'Paid club','',100,'','');
      UPDATE tables SET private=1,owner_id=2 WHERE id='nlh-gold-01';`);
    const token = await s.login('DansiDanutz', 'ggpoker');
    const player = db.prepare("SELECT id FROM users WHERE nick='DansiDanutz' OR login='DansiDanutz'").get().id;
    const club = async (as = token) => (await s.get('/api/organizers/2', { token: as })).data;
    const start = (as = token) => s.post('/api/organizers/2/free-week', { token: as, body: {} });
    const offer = (enabled) => db.prepare("INSERT INTO organizer_club_free_week_offers VALUES(2,?,'') ON CONFLICT(owner_id) DO UPDATE SET enabled=excluded.enabled").run(enabled);
    sock = s.socket(token); await sock.opened;
    const join = () => sock.send({ type: 'join_table', tableId: 'nlh-gold-01', observe: true });

    // Off until the owner chooses it.
    assert.equal((await club()).freeWeekOffered, false);
    assert.equal((await start()).status, 409);
    offer(1);

    // Visitors see the offer; guests cannot take it.
    assert.equal((await s.get('/api/organizers/2')).data.freeWeekOffered, true);
    const guest = (await s.post('/api/auth/guest', { body: {} })).data;
    assert.equal((await start(guest.token)).status, 403);

    assert.equal((await club()).freeWeek.available, true);
    join(); assert.match((await sock.nextType('error')).error, /membership/i);
    const started = await start();
    assert.equal(started.status, 200, JSON.stringify(started.data));
    assert.ok(Math.abs(Date.parse(started.data.expiresAt) - Date.now() - 7 * DAY) < 60_000);
    const during = await club();
    assert.equal(during.freeWeek.active, true);
    assert.equal(during.membershipStatus, null, 'the week is not a paid membership');
    assert.equal(during.memberCount, 0, 'free players do not raise the club ranking');
    assert.ok(during.tables.length > 0);
    join(); assert.equal((await sock.nextType('joined')).tableId, 'nlh-gold-01');
    assert.equal((await s.post('/api/organizers/2/vote', { token, body: { stars: 5 } })).status, 403, 'rating is for approved members');
    // The cashier treats the week as membership.
    const funding = '/api/marketplace/chips/funding';
    assert.ok((await s.get(funding + '/clubs', { token })).data.clubs.some((c) => c.id === 2));
    const cash = await s.post(funding, { token, body: { organizerId: 2, amount: 5, key: 'week' } });
    assert.equal(cash.status, 200, JSON.stringify(cash.data));
    // Paying early is not refused as "already a member": it stops only at the payment settings this test has not got.
    assert.equal((await s.post('/api/organizers/2/entry', { token, body: {} })).status, 503);
    assert.equal((await start()).data.code ?? 'free_week_used', 'free_week_used');
    assert.equal((await start()).status, 409, 'one week per account');

    // The week ends.
    db.prepare('DELETE FROM organizer_club_free_weeks').run();
    db.prepare('INSERT INTO organizer_club_free_weeks VALUES(2,?,?,?)').run(player, new Date(Date.now() - 7 * DAY).toISOString(), new Date(Date.now() - 1).toISOString());
    const after = await club();
    assert.deepEqual([after.freeWeek.active, after.freeWeek.available, after.freeWeek.used, after.tables], [false, false, true, undefined]);
    assert.equal((await start()).status, 409);
    assert.equal((await s.post(funding, { token, body: { organizerId: 2, amount: 5, key: 'later' } })).data.code, 'member_required');
    assert.ok(!(await s.get(funding + '/clubs', { token })).data.clubs.some((c) => c.id === 2));

    // Leaving ends a running week, and it cannot be taken again.
    db.prepare('DELETE FROM organizer_club_free_weeks').run();
    assert.equal((await start()).status, 200);
    assert.equal((await s.post('/api/organizers/2/leave', { token, body: {} })).data.status, 'removed');
    assert.equal((await club()).freeWeek.active, false);
    assert.equal((await start()).status, 409);

    // Someone who was a member before is not new.
    db.prepare('DELETE FROM organizer_club_free_weeks').run();
    assert.equal((await club()).freeWeek.available, false);
    assert.equal((await start()).status, 409);
    assert.throws(() => db.prepare("INSERT INTO organizer_club_free_weeks VALUES(2,?,'a','b')").run(player) && db.prepare("UPDATE organizer_club_free_weeks SET expires_at='c'").run(), /immutable/);
  } finally { sock?.close?.(); db.close(); await s.stop?.(); await s.close?.(); }
});

test('a former member who asks to join again is not new; a first request still waiting is', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY); INSERT INTO users VALUES(1),(2),(3);
    CREATE TABLE organizer_club_members(organizer_id INTEGER,user_id INTEGER,status TEXT,message TEXT,created_at TEXT,updated_at TEXT,PRIMARY KEY(organizer_id,user_id));
    INSERT INTO organizer_club_members VALUES(1,2,'pending','','2026-12-01T00:00:00.000Z','2026-12-20T00:00:00.000Z'),(1,3,'pending','','2026-12-20T00:00:00.000Z','2026-12-20T00:00:00.001Z');`);
  const weeks = createClubFreeWeeks({ db, now: () => Date.parse('2026-12-26T00:00:00Z') });
  weeks.setOffered(1, true);
  assert.equal(weeks.view(1, 2, 100).available, false);
  assert.throws(() => weeks.start(1, 2, 100), (error) => error.code === 'free_week_new_members');
  assert.equal(weeks.view(1, 3, 100).available, true);
  assert.equal(weeks.start(1, 3, 100).active, true);
});
