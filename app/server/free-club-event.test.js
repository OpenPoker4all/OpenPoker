// SPDX-License-Identifier: AGPL-3.0-only
// A club can run a tournament that costs its players nothing: members and invited players register without
// Cash Chips or a ticket, the event is played to a winner, and no chip moves on the way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const later = (ms = 3_600_000) => new Date(Date.now() + ms).toISOString();

async function club(srv) {
  const made = {};
  for (const name of ['owner', 'member', 'guestlist', 'stranger']) {
    const r = await srv.post('/api/auth/register', { body: { login: `free_${name}`, nick: `free ${name}`, password: 'free-club-event-password' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    made[name] = r.data;
  }
  const { owner, member } = made;
  assert.equal((await srv.post('/api/marketplace/billing/free-week', { token: owner.token, body: {} })).status, 200);
  assert.equal((await srv.post(`/api/organizers/${owner.user.id}/knock`, { token: member.token, body: { message: '' } })).status, 200);
  assert.equal((await srv.post(`/api/organizers/me/requests/${member.user.id}/respond`, { token: owner.token, body: { decision: 'approved' } })).status, 200);
  return made;
}
let keys = 0;
const event = (extra = {}) => ({ economy: 'organizer', name: 'Friday free event', format: 'NLH', mode: 'STANDARD', buyin: 0, fee: 0, starting_stack: 1000, blind_speed: 1, start_at: later(), idempotencyKey: `free-event-${++keys}`, ...extra });

/** Starts the event now and lets every player go all-in until one is left. */
async function playOut(srv, db, id, players, sockets) {
  const path = `/api/tournaments/${id}`;
  db.prepare("UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second'),break_len_min=0 WHERE id=?").run(id);
  const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status;
  for (let i = 0; i < 100 && status() !== 'running'; i++) await wait(100);
  assert.equal(status(), 'running');
  for (const player of players) {
    const play = await srv.post(`${path}/play`, { token: player.token, body: {} });
    assert.equal(play.status, 200, JSON.stringify(play.data));
    const socket = srv.socket(player.token); sockets.push(socket); await socket.opened;
    const acted = new Set();
    socket.ws.on('message', (raw) => {
      const { type, state } = JSON.parse(String(raw));
      const me = type === 'state' && state?.players?.find((seat) => seat.isMe);
      const key = `${state?.handNo}:${state?.turnNo}`;
      if (!me || state.actor !== me.id || acted.has(key)) return;
      acted.add(key);
      socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
    });
    socket.send({ type: 'join_table', tableId: play.data.tableId });
  }
  for (let i = 0; i < 450 && status() === 'running'; i++) await wait(200);
  assert.equal(status(), 'completed');
}

test('a free club event is open to members and invited players, and plays to a winner without moving chips', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  const sockets = [];
  try {
    const { owner, member, guestlist, stranger } = await club(srv);
    const post = (path, who, body = {}) => srv.post(path, { token: who.token, body });
    for (const bad of [{ fee: 10 }, { mode: 'BOUNTY' }, { bounty: 5 }, { mode: 'SATELLITE' }, { rebuy_max: 1 }]) {
      const refused = await post('/api/tournaments/host', owner, event(bad));
      assert.equal(refused.status, 400, JSON.stringify(bad));
    }
    const hosted = await post('/api/tournaments/host', owner, event());
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id, path = `/api/tournaments/${id}`;
    const journals = () => db.prepare('SELECT COUNT(*) n FROM organizer_chip_journals').get().n;
    const before = journals();

    const sees = async (who) => (await srv.get('/api/tournaments', { token: who.token })).data.tournaments.some((t) => t.id === id);
    assert.equal(await sees(member), true, 'a member finds the event in the lobby');
    assert.equal((await srv.get(path, { token: member.token })).status, 200);
    const clubPage = async (who) => (await srv.get('/api/marketplace/chips/me', { token: who.token })).data.tournaments.map((t) => t.id);
    assert.deepEqual(await clubPage(member), [id], 'and on the club page, before holding any chips');
    assert.deepEqual(await clubPage(stranger), []);
    assert.equal(await sees(stranger), false);
    assert.equal((await srv.get(path, { token: stranger.token })).status, 404);

    assert.equal((await post(`${path}/register`, stranger)).status, 403, 'neither a member nor invited');
    assert.equal((await post(`${path}/register`, stranger, { invite: 'wrong' })).status, 403);
    assert.equal((await post('/api/marketplace/chips/tickets', stranger, { tournamentId: id, key: 'free-ticket' })).status, 409, 'no ticket is sold for it');
    const { invite } = (await post(`${path}/invite`, owner)).data;
    assert.equal((await post(`${path}/register`, guestlist, { invite, inviteHolder: member.user.id })).status, 409, 'another account kept this invitation');
    assert.equal((await post(`${path}/register`, guestlist, { invite })).status, 200);
    assert.equal((await post(`${path}/register`, member)).status, 200);
    assert.equal((await post(`${path}/register`, member)).status, 409, 'one entry each');
    assert.equal((await post(`${path}/unregister`, member)).status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM organizer_chip_tickets WHERE holder_id=? AND state='issued'").get(member.user.id).n, 0, 'leaving gives no ticket to pass on');
    assert.equal((await post(`${path}/register`, member)).status, 200);
    assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get(id).entrants, 2);

    await playOut(srv, db, id, [member, guestlist], sockets);
    assert.equal(journals(), before, 'no chip moved');
    const result = (await srv.get(path, { token: member.token })).data;
    assert.deepEqual(result.players.map((p) => p.rank).sort(), [1, 2], JSON.stringify(result.players));
    const listed = (await srv.get('/api/marketplace/billing/me', { token: owner.token })).data.tournaments.find((t) => t.id === id);
    assert.deepEqual(listed.podium.map(({ place, payout }) => [place, payout]), [[1, 0], [2, 0]], 'the organizer reads the result too');
  } finally {
    for (const socket of sockets) await socket.close();
    db.close(); await srv.stop();
  }
});

test('cancelling a free club event releases its players without a refund', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  try {
    const { owner, member } = await club(srv);
    const { id } = (await srv.post('/api/tournaments/host', { token: owner.token, body: event() })).data;
    assert.equal((await srv.post(`/api/tournaments/${id}/register`, { token: member.token, body: {} })).status, 200);
    const cancelled = await srv.del(`/api/tournaments/host/${id}`, { token: owner.token });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'), { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(id).n, 0);
      assert.equal(db.prepare('SELECT state FROM organizer_chip_tickets WHERE tournament_id=?').get(id).state, 'refunded');
    } finally { db.close(); }
  } finally { await srv.stop(); }
});

for (const mode of ['BOUNTY', 'MYSTERY']) test(`a club ${mode.toLowerCase()} event with chips pays every knockout and keeps the standings`, async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  const sockets = [];
  try {
    const { owner, member, guestlist, stranger } = await club(srv), players = [member, guestlist, stranger];
    db.prepare("INSERT INTO organizer_chip_accounts(organizer_id,account_key,balance) VALUES(?,?,?) ON CONFLICT DO UPDATE SET balance=excluded.balance").run(owner.user.id, `wallet:${owner.user.id}`, 9000);
    const { id } = (await srv.post('/api/tournaments/host', { token: owner.token, body: event({ buyin: 100, fee: 10, mode, bounty: 40 }) })).data;
    for (const player of players) {
      const key = `chips-${player.user.id}`;
      assert.equal((await srv.post('/api/marketplace/chips/transfer', { token: owner.token, body: { organizerId: owner.user.id, toUserId: player.user.id, amount: 500, key } })).status, 200);
      assert.equal((await srv.post(`/api/tournaments/${id}/register`, { token: player.token, body: {} })).status, 409, 'chips are asked for first');
      assert.equal((await srv.post('/api/marketplace/chips/tickets', { token: player.token, body: { tournamentId: id, key } })).status, 200);
      assert.equal((await srv.post(`/api/tournaments/${id}/register`, { token: player.token, body: {} })).status, 200);
    }
    await playOut(srv, db, id, players, sockets);
    const rows = (await srv.get(`/api/tournaments/${id}`, { token: owner.token })).data.players;
    assert.deepEqual(rows.map((row) => row.rank), [1, 2, 3]);
    assert.equal(rows.reduce((sum, row) => sum + row.payout, 0), 180, 'three buy-ins without their bounties');
    assert.equal(rows.reduce((sum, row) => sum + row.bounty, 0), 120, 'three bounties');
    for (const row of rows) {
      const wallet = db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `wallet:${row.id}`).balance;
      assert.equal(wallet, 500 - 110 + row.payout + row.bounty, `place ${row.rank}`);
    }
  } finally {
    for (const socket of sockets) await socket.close();
    db.close(); await srv.stop();
  }
});

test('an organizer is told before the start when their credits do not cover the player fee', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const { owner, member } = await club(srv), admin = await srv.login('admin', 'admin123');
    const notices = async () => (await srv.get('/api/notifications', { token: owner.token })).data.items.filter((item) => item.key.startsWith('event-credits:'));
    const fees = async () => (await srv.get('/api/marketplace/billing/me', { token: owner.token })).data.entrant_fees;
    const { id } = (await srv.post('/api/tournaments/host', { token: owner.token, body: event() })).data;
    assert.equal((await srv.post(`/api/tournaments/${id}/register`, { token: member.token, body: {} })).status, 200);
    assert.deepEqual([await fees(), await notices()], [[], []], 'the free week covers the fee');
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(later(8 * 86_400_000), id);
    assert.deepEqual((await fees()).map((row) => [row.id, row.fee_cents, row.short_cents]), [[id, 35, 35]], 'the event starts after the free week');
    assert.deepEqual(await notices(), [], 'a week ahead is too early for a notice');
    // As if the free week had ended and the event were tonight.
    db.exec('DROP TRIGGER organizer_free_weeks_no_update');
    db.prepare('UPDATE organizer_free_weeks SET expires_at=?').run(new Date().toISOString());
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(later(), id);
    assert.match((await notices())[0].body, /\$0\.35/);
    assert.equal((await srv.post('/api/admin/marketplace/billing/credits', { token: admin, body: { userId: owner.user.id, amountCents: 900, reference: 'notice-credit' } })).status, 200);
    assert.deepEqual((await fees()).map((row) => row.short_cents), [0]);
    assert.deepEqual(await notices(), []);
  } finally { db.close(); await srv.stop(); }
});
