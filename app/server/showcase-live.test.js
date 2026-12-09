import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sleep, startServer } from './test-helpers.js';
import { SHOWCASE_RULES, showcaseFormatForSlot, showcaseRegistrants, showcaseSlot } from './showcase-tournaments.js';

// End-to-end: with the showcase keeper on, the lobby always has a running bot tournament open to
// join, lists exactly one tournament for the next :00 or :30 (the game rotating by slot), and
// never offers a running event whose registration is already closed. Anyone signed in, a guest
// account included, can watch its live table.

let srv;

before(async () => {
  srv = await startServer({ env: { GGPOKER_SHOWCASE_TOURNAMENTS: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
});

after(async () => { await srv.stop(); });

const MIN = 60_000;
const HALF_HOUR = 30 * MIN;
const lateOpen = (t, now) => Date.parse(t.start_at) + (Number(t.late_reg) || 0) * MIN > now;

async function showcaseRows() {
  for (let i = 0; i < 50; i += 1) {
    const res = await srv.get('/api/tournaments');
    const rows = res.data.tournaments.filter((t) => t.id.startsWith('showcase-') && ['registering', 'running'].includes(t.status));
    if (rows.some((t) => t.status === 'running') && rows.some((t) => t.status === 'registering')) return rows;
    await sleep(100);
  }
  assert.fail('showcase events never appeared');
}

test('one running tournament open to join, and one listed for the next :00 or :30', async () => {
  const rows = await showcaseRows();
  const now = Date.now();
  const running = rows.filter((t) => t.status === 'running');
  const registering = rows.filter((t) => t.status === 'registering');
  assert.equal(running.length, 1, 'a fresh server starts one tournament now, not one per game');
  assert.ok(lateOpen(running[0], now), 'the running tournament can still be joined');
  assert.equal(registering.length, 1, 'exactly one tournament is listed for the next slot');
  const nextSlot = showcaseSlot(now) + 1;
  assert.equal(Date.parse(registering[0].start_at), nextSlot * HALF_HOUR);
  assert.equal(registering[0].format, showcaseFormatForSlot(nextSlot).format, 'the next slot plays the next game in the rotation');
  for (const t of rows) assert.ok(Number(t.late_reg) > 0, `${t.id} never opens with registration closed`);
});

test('the running event shows its bot field and the registering event its bot registrants', async () => {
  const rows = await showcaseRows();
  const running = rows.find((t) => t.status === 'running');
  const live = await srv.get(`/api/tournaments/${running.id}`);
  assert.equal(live.status, 200);
  assert.equal(live.data.players.filter((p) => p.isBot).length, SHOWCASE_RULES.bots);
  assert.equal(live.data.tables.length, SHOWCASE_RULES.bots / 6);
  const registering = rows.find((t) => t.status === 'registering');
  const lobby = await srv.get(`/api/tournaments/${registering.id}`);
  assert.equal(lobby.data.players.length, SHOWCASE_RULES.bots);
  assert.ok(lobby.data.players.every((p) => p.isBot));
});

test('a guest account can watch the running tournament\'s live table', async () => {
  const rows = await showcaseRows();
  const running = rows.find((t) => t.status === 'running');
  const guest = await srv.post('/api/auth/guest', { body: {} });
  assert.equal(guest.status, 200, JSON.stringify(guest.data));
  const { token } = guest.data;
  const watch = await srv.get(`/api/tournaments/${running.id}/watch`, { token });
  assert.equal(watch.status, 200, JSON.stringify(watch.data));
  const socket = srv.socket(token); await socket.opened;
  let state = null;
  socket.ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === 'state' && !state) state = m.state; });
  socket.send({ type: 'join_table', tableId: watch.data.tableId, observe: true });
  for (let i = 0; i < 50 && !state; i++) await sleep(100);
  socket.close();
  assert.ok(state, 'the watcher receives the live table');
  assert.ok(state.players.filter((p) => p && !p.empty).length >= 2, 'with players at it');
  assert.ok(!state.players.some((p) => p?.isMe), 'watching never takes a seat');
});

test('a late player adds one stack without replacing a bot competitor', async () => {
  const rows = await showcaseRows();
  const late = rows.find((t) => t.status === 'running' && lateOpen(t, Date.now()));
  const signup = await srv.post('/api/auth/register', { body: { login: 'showcase_player', nick: 'Showcase', password: 'secret12' } });
  assert.equal(signup.status, 200, JSON.stringify(signup.data));
  const { token } = signup.data;
  const reg = await srv.post(`/api/tournaments/${late.id}/register`, { token });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  const play = await srv.post(`/api/tournaments/${late.id}/play`, { token });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  const lobby = await srv.get(`/api/tournaments/${late.id}`);
  assert.equal(lobby.data.tables.length, Math.ceil((SHOWCASE_RULES.bots + 1) / 6), 'one more entrant than the bot field opens one more six-seat flight');
  assert.equal(lobby.data.players.filter((p) => p.isBot).length, SHOWCASE_RULES.bots);
  assert.equal(lobby.data.tournament.entrants, SHOWCASE_RULES.bots + 1);
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const state = JSON.parse(db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(late.id).state);
    assert.equal(state.flights.flatMap((f) => f.players).reduce((sum, p) => sum + p.stack, 0), (SHOWCASE_RULES.bots + 1) * SHOWCASE_RULES.startingStack);
  } finally { db.close(); }
  assert.equal(lobby.data.players.filter((p) => !p.isBot).length, 1);
});

test('a registered player cannot start a demo event early; at its slot it starts with the listed bots and stays open', async () => {
  const rows = await showcaseRows();
  const registering = rows.find((t) => t.status === 'registering');
  const signup = await srv.post('/api/auth/register', { body: { login: 'showcase_early', nick: 'Early', password: 'secret12' } });
  const { token } = signup.data;
  assert.equal((await srv.post(`/api/tournaments/${registering.id}/register`, { token })).status, 200);
  const play = await srv.post(`/api/tournaments/${registering.id}/play`, { token });
  assert.equal(play.status, 409, JSON.stringify(play.data));
  const listed = (await srv.get(`/api/tournaments/${registering.id}`)).data.players.filter((p) => p.isBot).map((p) => p.nick);
  assert.deepEqual(listed, showcaseRegistrants(registering).map((r) => r.nick));

  srv.makeDue(registering.id);
  let started;
  for (let i = 0; i < 50; i++) {
    started = await srv.get(`/api/tournaments/${registering.id}`);
    if (started.data.tournament.status === 'running') break;
    await sleep(100);
  }
  assert.equal(started.data.tournament.status, 'running');
  assert.equal(started.data.players.filter((p) => p.isBot).length, SHOWCASE_RULES.bots, 'a pre-registered human must not reduce the promised bot field');
  assert.equal(started.data.players.filter((p) => !p.isBot).length, 1);
  assert.equal(started.data.lateReg.open, true, 'a slot event is open to join when it starts');
});

test('demo events pay no prize money', async () => {
  const rows = await showcaseRows();
  for (const t of rows) assert.equal(t.buyin + t.fee + t.gtd, 0, t.id);
});
