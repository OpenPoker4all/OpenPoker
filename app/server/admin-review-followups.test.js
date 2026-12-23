// SPDX-License-Identifier: AGPL-3.0-only
// Admin pause across a restart, casino limits on prop bets, exact player hands, Short Deck refunds.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';
import { TournamentRoom } from './tournament-room.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SHORT_DECK = 'play-short-deck-bounty';

function makeRoom(tournament = {}) {
  return new TournamentRoom({
    id: 'paused-event', seats: 6,
    tournament: { id: 'paused-event', blindEvery: 10, level: 3, ...tournament },
    ops: { table: () => null, createTable: () => null, broadcast: () => {} },
  });
}

test('a restart keeps an administrator pause and the blind time left', () => {
  const now = Date.now();
  const room = makeRoom({ levelStartedAt: now - 4 * MINUTE });
  room.pauseByAdmin('Checking a hand', now);

  const restored = makeRoom();
  restored.restore(JSON.parse(JSON.stringify(room.snapshot())), now + 30 * MINUTE);
  assert.equal(restored.adminPaused, true);
  assert.equal(restored.adminPauseReason, 'Checking a hand');
  assert.equal(restored.tournament.adminPaused, true, 'the blind clock and tables see the pause');
  assert.equal(restored.syncLevel(now + 60 * MINUTE), 3, 'the level holds');

  const resumedAt = now + 90 * MINUTE;
  restored.resumeByAdmin(resumedAt);
  assert.equal(resumedAt - restored.tournament.levelStartedAt, 4 * MINUTE, 'only the time played before the pause counts');
});

test('a tournament that was not paused comes back running', () => {
  const restored = makeRoom();
  restored.restore(JSON.parse(JSON.stringify(makeRoom({ levelStartedAt: Date.now() }).snapshot())));
  assert.equal(restored.adminPaused, false);
  assert.equal(restored.tournament.adminPaused, undefined);
});

let srv;
let db;
let admin;
before(async () => {
  srv = await startServer();
  db = openFixtureDb(srv.dataDir);
  admin = await srv.login('admin', 'admin123');
});
after(async () => { db?.close(); await srv?.stop(); });

const guest = async () => (await srv.post('/api/auth/guest', { body: {} })).data;
const casino = async (body) => {
  const saved = await srv.post('/api/admin/casino/config', { token: admin, body: { ...body, reason: 'Checking the limits' } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
};

test('prop bets follow the casino switches and limits when created and when joined', async () => {
  const [ana, bo] = [await guest(), await guest()];
  const create = (amount) => srv.post('/api/propbets', { token: ana.token, body: {
    type: 'bankroll', amount, maxBettors: 2, goal: 50_000, startAt: Date.now() + 60 * MINUTE, endAt: Date.now() + 60 * MINUTE + DAY,
  } });
  const open = await create(1_000);
  assert.equal(open.status, 200, JSON.stringify(open.data));
  const join = () => srv.post(`/api/propbets/${open.data.bet.id}/join`, { token: bo.token });

  await casino({ games: { propbet: { enabled: true, minBet: 100, maxBet: 500 } } });
  assert.equal((await create(1_000)).status, 400);
  assert.equal((await join()).status, 400);
  await casino({ games: { propbet: { enabled: false, minBet: 10, maxBet: 1_000_000 } } });
  assert.equal((await join()).status, 503);
  await casino({ enabled: false, games: { propbet: { enabled: true, minBet: 10, maxBet: 1_000_000 } } });
  assert.equal((await join()).status, 503);
  await casino({ enabled: true });
  assert.equal((await join()).status, 200);
});

test("a player's recent hands never include another player whose ID starts the same", async () => {
  const add = db.prepare("INSERT INTO hands (hand_id, hand_no, table_id, table_name, game, board, pot, players, result) VALUES (?, 1, 't', 'T', 'holdem', '', 0, ?, '{}')");
  add.run('own-hand', JSON.stringify([{ id: 1, nick: 'one' }]));
  add.run('other-hand', JSON.stringify([{ id: 12, nick: 'twelve' }, { id: 100, nick: 'hundred' }]));
  add.run('broken-hand', '[{"id":1');
  const res = await srv.get('/api/admin/users/1/details', { token: admin });
  assert.equal(res.status, 200);
  const ids = res.data.recentHands.map((hand) => hand.hand_id);
  assert.ok(ids.includes('own-hand'));
  assert.ok(!ids.includes('other-hand') && !ids.includes('broken-hand'), ids.join());
});

test('an administrator can unregister and refund a Short Deck Bounty player', async () => {
  const player = await guest();
  const wallet = () => ({ ...db.prepare('SELECT balance, play_chips FROM users WHERE id = ?').get(player.user.id) });
  const start = wallet();
  const joined = await srv.post(`/api/tournaments/${SHORT_DECK}/register`, { token: player.token });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  assert.notDeepEqual(wallet(), start);

  const out = await srv.post(`/api/admin/tournaments/${SHORT_DECK}/unregister`, { token: admin, body: { userId: player.user.id, reason: 'Player asked to leave' } });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.deepEqual(wallet(), start);
  for (const table of ['tourney_regs', 'play_pko_entries'])
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE tournament_id = ? AND user_id = ?`).get(SHORT_DECK, player.user.id).n, 0, table);
});
