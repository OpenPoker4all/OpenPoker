// Finishing places and the blind clock on a live server: a player who leaves a
// multi-table event is ranked like a bust, and a room cached before the start
// begins level 1 at the real start, not when it was first opened.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sleep, startServer } from './test-helpers.js';

const LEVEL_MINUTES = 10;
let srv;
let admin;

before(async () => {
  srv = await startServer();
  admin = await srv.login('admin', 'admin123');
});

after(async () => { await srv.stop(); });

async function createEvent(id) {
  const created = await srv.post('/api/admin/tournaments', {
    token: admin,
    body: {
      id, name: id, buyin: 0, fee: 0, gtd: 0,
      start_at: new Date(Date.now() + 3600_000).toISOString(),
      status: 'registering', max_players: 100, starting_stack: 10000, blind_speed: LEVEL_MINUTES, late_reg: 60,
    },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
}

async function registeredPlayer(id, login) {
  const signup = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
  assert.equal(signup.status, 200, JSON.stringify(signup.data));
  const reg = await srv.post(`/api/tournaments/${id}/register`, { token: signup.data.token });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  return signup.data;
}

test('a player who leaves a running event gets a finishing place, not a bare forfeit', async () => {
  const id = 'leave-place';
  await createEvent(id);
  const leaver = await registeredPlayer(id, 'leave_place_a');
  await registeredPlayer(id, 'leave_place_b');
  srv.makeDue(id);
  const play = await srv.post(`/api/tournaments/${id}/play`, { token: leaver.token });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  const before = (await srv.get(`/api/tournaments/${id}`)).data;
  const field = before.players.length;
  assert.ok(field >= 2, 'the field is seated');

  const sock = srv.socket(leaver.token);
  await sock.opened;
  sock.send({ type: 'join_table', tableId: play.data.tableId });
  await sock.nextType('joined');
  sock.send({ type: 'leave_table', tableId: play.data.tableId });
  await sleep(300);
  await sock.close();

  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'), { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const rows = db.prepare("SELECT memo FROM transactions WHERE user_id=? AND kind='tourney_payout'").all(leaver.user.id);
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.match(rows[0].memo, new RegExp(`finished ${field}(st|nd|rd|th)$`), 'the leaver finishes last of the seated field');
  } finally { db.close(); }
  const after = (await srv.get(`/api/tournaments/${id}`)).data;
  assert.equal(after.players.filter((p) => !p.finished).length, field - 1);
  const out = after.players.filter((p) => p.finished);
  assert.deepEqual(out.map((p) => [p.id, p.rank, p.payout]), [[leaver.user.id, field, 0]], 'the lobby keeps the leaver listed with the place they took');
});

test('a room cached before the start begins level 1 at the real start', async () => {
  const id = 'cached-clock';
  await createEvent(id);
  const player = await registeredPlayer(id, 'cached_clock_a');
  await registeredPlayer(id, 'cached_clock_b');
  // Opening the event early is refused, but it caches the room.
  const early = await srv.post(`/api/tournaments/${id}/play`, { token: player.token });
  assert.equal(early.status, 409, JSON.stringify(early.data));
  await sleep(1500);
  srv.makeDue(id);
  const startedAt = Date.now();
  const play = await srv.post(`/api/tournaments/${id}/play`, { token: player.token });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  const lobby = (await srv.get(`/api/tournaments/${id}`)).data;
  assert.equal(lobby.clock.level, 1);
  assert.ok(lobby.clock.levelEndsAt >= startedAt + LEVEL_MINUTES * 60000,
    `level 1 ends ${startedAt + LEVEL_MINUTES * 60000 - lobby.clock.levelEndsAt} ms early: the clock ran from the cache time`);
});
