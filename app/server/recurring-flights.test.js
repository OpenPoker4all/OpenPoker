// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, sleep, startServer, writeFixture } from './test-helpers.js';
import { recordPhaseFunding, recordPhaseQualifier } from './gg-tournament-catalog.js';
import { DAY_MS } from './tournament-recurrence.js';

const final = 'gg-weekender-final', flight = 'gg-weekender-day1a', group = 'weekender-2026';
const minute = 60_000;
const iso = ms => new Date(ms).toISOString();
const at = (db, id) => db.prepare('SELECT start_at FROM tournaments WHERE id=?').get(id).start_at;
const schedule = (db, id, ms) => db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(iso(ms), id);
async function waitForSlot(db, id, expected) {
  for (let i = 0; i < 80 && at(db, id) !== iso(expected); i++) await sleep(50);
  assert.equal(at(db, id), iso(expected));
}

const slow = { GGPOKER_TOURNEY_SCHEDULER_MS: '3600000' };

test('restart repairs a reversed Weekender before the first list or detail request and keeps its daily slot', async t => {
  const seed = await startServer({ env: slow });
  const { dataDir } = seed;
  await seed.stop();
  const slot = Date.now() + 60 * minute;
  writeFixture(dataDir, db => {
    schedule(db, final, slot);
    schedule(db, flight, slot + 55 * minute);
  });
  const srv = await startServer({ dataDir, env: slow });
  t.after(() => srv.stop());
  const rows = (await srv.get('/api/tournaments')).data.tournaments;
  assert.equal(rows.find(r => r.id === flight).start_at, iso(slot + 55 * minute));
  assert.equal(rows.find(r => r.id === final).start_at, iso(slot + DAY_MS));
  assert.equal((await srv.get('/api/tournaments/' + final)).data.tournament.start_at, iso(slot + DAY_MS));
});

test('each empty daily repeat follows the last eligible flight, including its late registration', async t => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '80' } });
  const db = openFixtureDb(srv.dataDir);
  t.after(async () => { db.close(); await srv.stop(); });
  const slot = Date.now() + 180 * minute;
  writeFixture(srv.dataDir, d => {
    schedule(d, flight, slot - 125 * minute - 3 * DAY_MS);
    schedule(d, final, slot);
    const add = d.prepare(`INSERT INTO tournaments (id,name,buyin,start_at,late_reg,phase_type,phase_group,enabled,private)
      VALUES (?, 'Flight B', 100, ?, 60, 'day1', ?, ?, ?)`);
    add.run('flight-b', iso(slot - 60 * minute), group, 1, 0);
    add.run('other-group', iso(slot + 4 * DAY_MS), 'other', 1, 0);
    add.run('disabled', iso(slot + 4 * DAY_MS), group, 0, 0);
    add.run('hosted', iso(slot + 4 * DAY_MS), group, 1, 1);
  });
  await waitForSlot(db, flight, slot - 125 * minute);
  await waitForSlot(db, final, slot + DAY_MS);
  // Simulate another empty run and several missed sweeps. Both dates must advance in the same sweep.
  writeFixture(srv.dataDir, d => {
    schedule(d, flight, slot - 2 * DAY_MS + 55 * minute);
    schedule(d, final, slot);
  });
  await waitForSlot(db, flight, slot + 55 * minute);
  await waitForSlot(db, final, slot + DAY_MS);
});

test('completed flights and finals return in order without moving an already aligned final again', async t => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '80' } });
  const db = openFixtureDb(srv.dataDir);
  t.after(async () => { db.close(); await srv.stop(); });
  const slot = Date.now() + 60 * minute;
  writeFixture(srv.dataDir, d => {
    schedule(d, flight, slot - DAY_MS + 55 * minute);
    schedule(d, final, slot - DAY_MS);
    d.prepare("UPDATE tournaments SET status='completed' WHERE phase_group=?").run(group);
  });
  await waitForSlot(db, flight, slot + 55 * minute);
  await waitForSlot(db, final, slot + DAY_MS);
  const read = () => db.prepare('SELECT start_at,run_id,status FROM tournaments WHERE id=?').get(final);
  const aligned = read();
  assert.equal(aligned.status, 'registering');
  await sleep(300);
  assert.deepEqual(read(), aligned);
});

test('a later recurring flight cannot defer an earned final or claim its entries early', async t => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '80' } });
  const db = openFixtureDb(srv.dataDir);
  t.after(async () => { db.close(); await srv.stop(); });
  const player = (await srv.post('/api/auth/register', { body: { login: 'Fern', nick: 'Fern', password: 'fixture-only-123' } })).data;
  const slot = Date.now() + 60 * minute;
  const source = { phaseGroup: group, sourceTournamentId: flight, sourceRun: iso(slot - DAY_MS) };
  writeFixture(srv.dataDir, d => {
    schedule(d, flight, slot + 55 * minute);
    schedule(d, final, slot);
    recordPhaseFunding(d, { ...source, amount: 2000 });
  });
  await sleep(300);
  assert.equal(at(db, final), iso(slot));
  writeFixture(srv.dataDir, d => {
    recordPhaseQualifier(d, { ...source, userId: player.user.id, nick: 'Fern', stack: 20000 });
    d.prepare(`INSERT INTO tournaments (id,name,buyin,start_at,status,phase_type,phase_group)
      VALUES ('paused-b','Flight B',100,?,'paused','day1',?)`).run(iso(slot - DAY_MS), group);
    schedule(d, final, Date.now() - minute);
  });
  await sleep(300);
  const play = () => srv.post('/api/tournaments/' + final + '/play', { token: player.token });
  const waiting = await play();
  assert.equal(waiting.status, 409);
  assert.match(waiting.data.error, /Day 1/);
  assert.equal(db.prepare('SELECT claimed_by FROM tournament_phase_funding WHERE phase_group=?').get(group).claimed_by, null);
  db.prepare("UPDATE tournaments SET status='completed' WHERE id='paused-b'").run();
  assert.equal((await play()).status, 200, 'a future repeat must not block this final');
});

test('a freeroll qualifier keeps the current final on restart even with no money carried forward', async t => {
  const seed = await startServer({ env: slow });
  const { dataDir } = seed;
  const player = (await seed.post('/api/auth/register', {
    body: { login: 'Elm', nick: 'Elm', password: 'fixture-only-123' },
  })).data;
  await seed.stop();
  const slot = Date.now() + 60 * minute;
  writeFixture(dataDir, db => {
    schedule(db, final, slot);
    schedule(db, flight, slot + 55 * minute);
    db.prepare('UPDATE tournaments SET buyin=0,fee=0 WHERE id=?').run(flight);
    recordPhaseQualifier(db, {
      phaseGroup: group, sourceTournamentId: flight, sourceRun: iso(slot - DAY_MS),
      userId: player.user.id, nick: 'Elm', stack: 25000,
    });
  });
  const srv = await startServer({ dataDir, env: slow });
  t.after(() => srv.stop());
  const lobby = (await srv.get('/api/tournaments/' + final)).data;
  assert.equal(lobby.tournament.start_at, iso(slot));
  assert.equal(lobby.tournament.entrants, 1);
});
