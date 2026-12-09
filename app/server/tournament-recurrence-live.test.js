import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { sleep, startServer } from './test-helpers.js';

// End-to-end: a house event nobody registered for repeats tomorrow instead of starting
// empty, and one lone registrant starts against bots instead of sitting at a dead table.

let srv;
let admin;
const H = 3_600_000;

before(async () => {
  srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  admin = await srv.login('admin', 'admin123');
});

after(async () => { await srv.stop(); });

async function createEvent(id, startAt, { gtd = 0 } = {}) {
  const res = await srv.post('/api/admin/tournaments', {
    token: admin,
    body: { id, name: id, buyin: 0, fee: 0, gtd, start_at: startAt, status: 'registering', max_players: 100, starting_stack: 10000, blind_speed: 10, late_reg: 60, entrants: 30 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
}

async function waitFor(id, pred) {
  for (let i = 0; i < 60; i += 1) {
    const t = (await srv.get(`/api/tournaments/${id}`)).data;
    if (pred(t)) return t;
    await sleep(100);
  }
  return (await srv.get(`/api/tournaments/${id}`)).data;
}

test('a due house event with no registrants repeats at the same time tomorrow', async () => {
  // Registration opens in the future, then the clock "passes" it: create it due a few seconds from now.
  const startAt = new Date(Date.now() + 1500).toISOString();
  await createEvent('house-empty', startAt);
  const lobby = await waitFor('house-empty', (t) => Date.parse(t.tournament.start_at) > Date.parse(startAt));
  assert.equal(lobby.tournament.status, 'registering');
  assert.equal(Date.parse(lobby.tournament.start_at) - Date.parse(startAt), 24 * H);
});

test('a lone registrant starts against bots and the table deals', async () => {
  const startAt = new Date(Date.now() + 2000).toISOString();
  await createEvent('house-solo', startAt);
  const signup = await srv.post('/api/auth/register', { body: { login: 'house_solo', nick: 'Solo', password: 'secret12' } });
  assert.equal(signup.status, 200, JSON.stringify(signup.data));
  const reg = await srv.post('/api/tournaments/house-solo/register', { token: signup.data.token });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  const lobby = await waitFor('house-solo', (t) => t.tournament.status === 'running' && t.players.length > 1);
  assert.equal(lobby.tournament.status, 'running');
  assert.equal(lobby.players.filter((p) => !p.isBot).length, 1);
  assert.equal(lobby.players.length, 6, 'one full table: the player and five bots');
});

test('a house event stuck running with nobody in it goes back to registering', async () => {
  const startAt = new Date(Date.now() - 18 * 24 * H + 2 * H).toISOString(); // started empty 18 days ago
  const res = await srv.post('/api/admin/tournaments', {
    token: admin,
    body: { id: 'house-stuck', name: 'house-stuck', buyin: 0, fee: 0, gtd: 0, start_at: startAt, status: 'running', max_players: 100, starting_stack: 10000, blind_speed: 10, late_reg: 60, entrants: 30 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const lobby = await waitFor('house-stuck', (t) => t.tournament.status === 'registering');
  assert.equal(lobby.tournament.status, 'registering');
  const next = Date.parse(lobby.tournament.start_at);
  assert.ok(next > Date.now() && next - Date.now() <= 24 * H, 'next start is within a day');
  assert.equal((next - Date.parse(startAt)) % (24 * H), 0, 'same time of day');
});

async function soloStart(id, login, opts) {
  await createEvent(id, new Date(Date.now() + 2000).toISOString(), opts);
  const signup = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
  assert.equal(signup.status, 200, JSON.stringify(signup.data));
  const reg = await srv.post(`/api/tournaments/${id}/register`, { token: signup.data.token });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  return signup.data.token;
}

test('a guaranteed house event never deals a lone registrant in against bots', async () => {
  // Below the two-player minimum field it neither runs (a dead table) nor adds bots:
  // the entry is refunded and the event repeats at its next daily start.
  const startAt = Date.now() + 2000;
  await soloStart('house-gtd', 'house_gtd', { gtd: 500 });
  const lobby = await waitFor('house-gtd', (t) => Date.parse(t.tournament.start_at) > startAt + H);
  assert.equal(lobby.tournament.status, 'registering');
  await sleep(300);
  const after = (await srv.get('/api/tournaments/house-gtd')).data;
  assert.equal(after.tournament.status, 'registering', 'never started');
  assert.equal(after.players.filter((p) => p.isBot).length, 0, 'no bots in an event with prize money');
});

test('a house event whose only player leaves is closed, then repeats at its next daily start', async () => {
  const token = await soloStart('house-left', 'house_left');
  const running = await waitFor('house-left', (t) => t.tournament.status === 'running' && t.players.length > 1);
  assert.equal(running.tournament.status, 'running');
  const play = await srv.post('/api/tournaments/house-left/play', { token });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  const sock = srv.socket(token);
  try {
    await sock.opened;
    sock.send({ type: 'join_table', tableId: play.data.tableId });
    await sock.nextType('joined');
    await sock.nextType('state');
    sock.send({ type: 'leave_table', tableId: play.data.tableId });
    // Closed, never wiped back to today's start: it comes back registering tomorrow, fresh.
    const next = await waitFor('house-left', (t) => t.tournament.status === 'registering');
    assert.equal(next.tournament.status, 'registering');
    assert.equal(Date.parse(next.tournament.start_at) - Date.parse(running.tournament.start_at), 24 * H, 'same time tomorrow');
    assert.equal(next.tournament.entrants, 0);
    const again = await srv.post('/api/tournaments/house-left/register', { token });
    assert.equal(again.status, 200, 'yesterday\'s spent entry does not block today\'s: ' + JSON.stringify(again.data));
  } finally { await sock.close(); }
});
