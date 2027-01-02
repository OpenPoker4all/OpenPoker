import test from 'node:test';
import assert from 'node:assert/strict';
import { createHouseBots, houseBotTarget, SEEDED_EVENT_IDS } from './house-bots.js';
import { openFixtureDb, sleep, startServer, writeFixture } from './test-helpers.js';

const house = (over = {}) => ({ id: 't9', owner_id: null, private: 0, chip_economy: 0, ruleset: '', max_players: 1000, ...over });

test('only the seeded house events get a bot field, sized by event', () => {
  assert.equal(SEEDED_EVENT_IDS.length, 22);
  assert.equal(houseBotTarget(house()), 120);
  assert.equal(houseBotTarget(house({ id: 't1' })), 54);
  assert.equal(houseBotTarget(house({ id: 'sat-mid' })), 6);
  assert.equal(houseBotTarget(house({ id: 'club-event' })), 0);
  assert.equal(houseBotTarget(house({ owner_id: 7 })), 0);
  assert.equal(houseBotTarget(house({ private: 1 })), 0);
  assert.equal(houseBotTarget(house({ chip_economy: 1 })), 0);
});

/** An in-memory field: the counts `reconcile` reads and the entries it asks for. */
function fakeField({ humans = 0, seats = 144 } = {}) {
  const bots = new Set();
  const synced = [];
  const field = createHouseBots({
    seats,
    counts: () => ({ humans, bots: bots.size }),
    syncEntrants: (id) => synced.push(id),
    botAt: (position) => position + 1,
    isEntered: (_id, uid) => bots.has(uid),
    enter: (uid) => bots.add(uid),
    lastBots: (_id, n) => [...bots].slice(-n),
    withdraw: (uid) => bots.delete(uid),
  });
  return { field, bots, synced, setHumans: (n) => { humans = n; } };
}

test('a field fills in steps, stops at its target and enters each bot once', () => {
  const { field, bots, synced } = fakeField();
  assert.equal(field.reconcile(house(), { limit: 50 }), 50);
  assert.equal(field.reconcile(house(), { limit: 100 }), 70);
  assert.equal(field.reconcile(house(), { limit: 100 }), 0);
  assert.equal(bots.size, 120);
  assert.ok(synced.includes('t9'), 'the advertised count is set from real entries');
});

test('bots give up places when people need them', () => {
  const { field, bots, setHumans } = fakeField();
  field.reconcile(house());
  setHumans(24);
  field.reconcile(house(), { reserve: 1 });
  assert.equal(bots.size, 119, 'one place opens for the next person');
  setHumans(144);
  field.reconcile(house());
  assert.equal(bots.size, 0, 'a field full of people has no bots');
});

test('an event nobody seeded is left alone', () => {
  const { field, synced } = fakeField();
  assert.equal(field.reconcile(house({ id: 'club-event' })), 0);
  assert.deepEqual(synced, []);
});

const HOUR = 3_600_000;
const ENV = { DANGG_PLAY_ROTATION: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' };

async function until(read, ok, tries = 200) {
  let value = await read();
  for (let i = 0; i < tries && !ok(value); i += 1) { await sleep(100); value = await read(); }
  return value;
}

test('seeded events advertise real labelled bots, admit people, and play with bots alone', { timeout: 120_000 }, async () => {
  const srv = await startServer({ env: ENV });
  const db = openFixtureDb(srv.dataDir);
  const event = async (id) => (await srv.get(`/api/tournaments/${id}`)).data;
  try {
    const list = await until(async () => (await srv.get('/api/tournaments')).data.tournaments,
      (rows) => SEEDED_EVENT_IDS.every((id) => { const t = rows.find((r) => r.id === id); return t && t.bots === houseBotTarget(t); }));
    for (const id of SEEDED_EVENT_IDS) {
      const row = list.find((t) => t.id === id);
      const target = houseBotTarget(row);
      assert.equal(row.entrants, target, `${id} advertises only real entries`);
      assert.equal(row.bots, target, `${id} says how many are bots`);
    }
    const lobby = await event('t9');
    assert.equal(lobby.players.length, 120);
    assert.ok(lobby.players.every((p) => p.isBot), 'every bot is labelled before the start');
    // Only players with a rated hand are ranked: rate every account so people and bots tie.
    writeFixture(srv.dataDir, (d) => d.prepare("INSERT OR IGNORE INTO elo_ratings (user_id, game, elo) SELECT id, 'holdem', elo FROM users").run());
    const ranking = (await srv.get('/api/elo')).data;
    const rated = Object.values(ranking).find((v) => Array.isArray(v) && v[0]?.nick);
    const firstBot = rated.findIndex((r) => r.isBot);
    assert.ok(firstBot > 0 && rated.slice(firstBot).filter((r) => r.elo === rated[firstBot].elo).every((r) => r.isBot), 'bots are marked and rank after people with the same rating');
    const accounts = db.prepare('SELECT COUNT(*) n FROM play_rotation_bots').get().n;
    assert.equal(accounts, 120, 'the events share one pool of bot accounts');

    // The room holds 144 seats: with the event capped at 120, a person takes a bot's place.
    writeFixture(srv.dataDir, (d) => d.prepare("UPDATE tournaments SET max_players=120 WHERE id='t9'").run());
    const atCapacity = (await srv.get('/api/tournaments')).data.tournaments.find(t => t.id === 't9');
    assert.equal(atCapacity.registrationFull, false, 'a person can replace a pre-start house bot');
    assert.equal((await event('t9')).lateReg.open, true, 'the lobby offers the same seat');
    const signup = await srv.post('/api/auth/register', { body: { login: 'house_person', nick: 'HousePerson', password: 'secret12' } });
    assert.equal(signup.status, 200, JSON.stringify(signup.data));
    const person = signup.data;
    const joined = await srv.post('/api/tournaments/t9/register', { token: person.token });
    assert.equal(joined.status, 200, JSON.stringify(joined.data));
    const after = (await srv.get('/api/tournaments')).data.tournaments.find((t) => t.id === 't9');
    assert.equal(after.entrants, 120);
    assert.equal(after.bots, 119);
    assert.equal(after.registrationFull, false, 'another bot can still give up its seat');

    // Bot-owned satellite seats are protected by the same rule as human seats.
    writeFixture(srv.dataDir, d => d.prepare(`UPDATE tourney_regs SET entry_id='satellite:' || entry_id
      WHERE tournament_id='t9' AND user_id IN (SELECT user_id FROM play_rotation_bots)`).run());
    assert.equal((await event('t9')).lateReg.full, true);
    assert.equal((await srv.get('/api/tournaments')).data.tournaments.find(t => t.id === 't9').registrationFull, true);

    // A due event starts and is played by its bots although no person entered.
    writeFixture(srv.dataDir, (d) => d.prepare("UPDATE tournaments SET start_at=? WHERE id='t1'").run(new Date(Date.now() - 1000).toISOString()));
    const running = await until(() => event('t1'), (e) => e.tournament.status === 'running' && e.tables?.length > 0);
    assert.equal(running.tournament.status, 'running');
    assert.equal(running.players.length, 54);
    assert.ok(running.players.every((p) => p.isBot));
    await sleep(6_000);
    const later = await event('t1');
    assert.equal(later.tournament.status, 'running', 'the keeper does not close a bots-only event');
    assert.ok(later.tables.length > 0);

    // Free entries paid by the house are on the ledger; no bot goes below zero.
    const grants = db.prepare("SELECT COUNT(*) n FROM transactions WHERE tournament_id='t1' AND kind='bot_entry_grant'").get().n;
    assert.ok(grants > 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM users u JOIN play_rotation_bots b ON b.user_id=u.id WHERE u.balance<0').get().n, 0);
    assert.ok(Date.parse((await event('t9')).tournament.start_at) - Date.now() < 48 * HOUR);
  } finally { db.close(); await srv.stop(); }
});
