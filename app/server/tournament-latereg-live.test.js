import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { sleep, startServer } from './test-helpers.js';

// End-to-end: an event starts only at its scheduled time, a late registrant in a
// paid event is dealt in at once with no bots, their buy-in reaches the prize
// pool, and a player whose entry is spent cannot buy a second one.

let srv;
let admin;
const BUYIN = 100;
const FEE = 10;

before(async () => {
  srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  admin = await srv.login('admin', 'admin123');
});

after(async () => { await srv.stop(); });

async function createEvent(id, startAt, { buyin = BUYIN, fee = FEE } = {}) {
  const res = await srv.post('/api/admin/tournaments', {
    token: admin,
    body: { id, name: id, buyin, fee, gtd: 0, start_at: startAt, status: 'registering', max_players: 100, starting_stack: 10000, blind_speed: 10, late_reg: 60, entrants: 0 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
}

async function signup(login) {
  const res = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.token;
}

async function register(id, token) {
  return srv.post(`/api/tournaments/${id}/register`, { token });
}

async function waitFor(id, pred) {
  for (let i = 0; i < 60; i += 1) {
    const t = (await srv.get(`/api/tournaments/${id}`)).data;
    if (pred(t)) return t;
    await sleep(100);
  }
  return (await srv.get(`/api/tournaments/${id}`)).data;
}

const sum = (payouts) => payouts.reduce((n, p) => n + (Number(p.amount) || 0), 0);

test('opening an event before its start time does not start it', async () => {
  await createEvent('early-play', new Date(Date.now() + 3_600_000).toISOString());
  const token = await signup('early_play');
  assert.equal((await register('early-play', token)).status, 200);
  const play = await srv.post('/api/tournaments/early-play/play', { token });
  assert.equal(play.status, 409, JSON.stringify(play.data));
  const lobby = (await srv.get('/api/tournaments/early-play')).data;
  assert.equal(lobby.tournament.status, 'registering');
});

test('a late registrant in a paid event is seated at once, with no bots, and pays into the pool', async () => {
  await createEvent('late-paid', new Date(Date.now() + 1500).toISOString());
  for (const login of ['late_a', 'late_b']) assert.equal((await register('late-paid', await signup(login))).status, 200);
  const running = await waitFor('late-paid', (t) => t.tournament.status === 'running' && t.players.length >= 2);
  assert.equal(running.tournament.status, 'running');

  const late = await signup('late_c');
  const reg = await register('late-paid', late);
  assert.equal(reg.status, 200, JSON.stringify(reg.data));

  const lobby = (await srv.get('/api/tournaments/late-paid')).data;
  assert.equal(lobby.players.filter((p) => p.isBot).length, 0, 'no bots in a paid event');
  assert.equal(lobby.players.length, 3, 'the late registrant holds a seat');
  assert.equal(lobby.prizePool, 3 * (BUYIN + FEE));
  assert.equal(sum(lobby.payouts), lobby.prizePool, 'the payouts include the late buy-in');

  // Opening the table after registering returns the seat already held.
  const play = await srv.post('/api/tournaments/late-paid/play', { token: late });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  const after = (await srv.get('/api/tournaments/late-paid')).data;
  assert.equal(after.players.filter((p) => p.isBot).length, 0, 'opening the table adds no bots');
});

test('a player whose entry is spent cannot register again', async () => {
  await createEvent('no-reentry', new Date(Date.now() + 1500).toISOString());
  const leaver = await signup('reentry_a');
  for (const token of [leaver, await signup('reentry_b')]) assert.equal((await register('no-reentry', token)).status, 200);
  const running = await waitFor('no-reentry', (t) => t.tournament.status === 'running' && t.players.length >= 2);
  assert.equal(running.tournament.status, 'running');

  const play = await srv.post('/api/tournaments/no-reentry/play', { token: leaver });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  const sock = srv.socket(leaver);
  try {
    await sock.opened;
    sock.send({ type: 'join_table', tableId: play.data.tableId });
    await sock.nextType('joined');
    sock.send({ type: 'leave_table', tableId: play.data.tableId });
    for (let i = 0; i < 40; i += 1) {
      const t = (await srv.get('/api/tournaments/no-reentry')).data;
      if (t.players.length < 2 || t.tournament.status !== 'running') break;
      await sleep(100);
    }
  } finally { await sock.close(); }

  const again = await register('no-reentry', leaver);
  assert.equal(again.status, 400, JSON.stringify(again.data));
  assert.match(again.data.error, /already/i);
});
