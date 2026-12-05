import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import { sleep, startServer } from './test-helpers.js';
import { SHOWCASE_FORMATS, SHOWCASE_RULES, showcaseRegistrants } from './showcase-tournaments.js';

// End-to-end: with the showcase keeper on, the lobby always offers a registering,
// a late-registration and a running bot event for every tournament game, and a
// real player can late-register into a bot flight.

let srv;

before(async () => {
  srv = await startServer({ env: { GGPOKER_SHOWCASE_TOURNAMENTS: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
});

after(async () => { await srv.stop(); });

const MIN = 60_000;

function phaseOf(t, now) {
  if (t.status === 'registering') return 'registering';
  const lateEnd = Date.parse(t.start_at) + (Number(t.late_reg) || 0) * MIN;
  return now < lateEnd ? 'late' : 'running';
}

async function showcaseRows() {
  for (let i = 0; i < 50; i += 1) {
    const res = await srv.get('/api/tournaments');
    const rows = res.data.tournaments.filter((t) => t.id.startsWith('showcase-') && ['registering', 'running'].includes(t.status));
    if (rows.length >= SHOWCASE_FORMATS.length * 3) return rows;
    await sleep(100);
  }
  assert.fail('showcase events never appeared');
}

test('every game has a registering, a late-reg and a running bot event', async () => {
  const rows = await showcaseRows();
  const now = Date.now();
  for (const fmt of SHOWCASE_FORMATS) {
    const phases = rows.filter((t) => t.format === fmt.format).map((t) => phaseOf(t, now)).sort();
    assert.deepEqual(phases, ['late', 'registering', 'running'], fmt.format);
  }
});

test('running events show their bot field and registering events show bot registrants', async () => {
  const rows = await showcaseRows();
  const now = Date.now();
  const running = rows.find((t) => phaseOf(t, now) === 'running');
  const live = await srv.get(`/api/tournaments/${running.id}`);
  assert.equal(live.status, 200);
  assert.equal(live.data.players.length, SHOWCASE_RULES.bots);
  assert.ok(live.data.players.every((p) => p.isBot));
  assert.equal(live.data.tables.length, 2);

  const registering = rows.find((t) => t.status === 'registering');
  const lobby = await srv.get(`/api/tournaments/${registering.id}`);
  assert.equal(lobby.data.players.length, SHOWCASE_RULES.bots);
  assert.ok(lobby.data.players.every((p) => p.isBot));
});

test('a late player adds one stack without replacing a bot competitor', async () => {
  const rows = await showcaseRows();
  const late = rows.find((t) => phaseOf(t, Date.now()) === 'late');
  const signup = await srv.post('/api/auth/register', { body: { login: 'showcase_player', nick: 'Showcase', password: 'secret12' } });
  assert.equal(signup.status, 200, JSON.stringify(signup.data));
  const { token } = signup.data;
  const reg = await srv.post(`/api/tournaments/${late.id}/register`, { token });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  const play = await srv.post(`/api/tournaments/${late.id}/play`, { token });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  const lobby = await srv.get(`/api/tournaments/${late.id}`);
  assert.equal(lobby.data.tables.length, 3, 'thirteen entrants need a third six-seat flight');
  assert.equal(lobby.data.players.filter(p=>p.isBot).length,12);
  assert.equal(lobby.data.tournament.entrants,13);
  const db=new DatabaseSync(path.join(srv.dataDir,'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try {const state=JSON.parse(db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(late.id).state);
    assert.equal(state.flights.flatMap(f=>f.players).reduce((sum,p)=>sum+p.stack,0),130000);
  } finally {db.close();}
  assert.equal(lobby.data.players.filter((p) => !p.isBot).length, 1);
});

test('a registered player cannot start a demo event early, and the listed bots are the ones seated', async () => {
  const rows = await showcaseRows();
  const registering = rows.find((t) => t.status === 'registering');
  const signup = await srv.post('/api/auth/register', { body: { login: 'showcase_early', nick: 'Early', password: 'secret12' } });
  const { token } = signup.data;
  assert.equal((await srv.post(`/api/tournaments/${registering.id}/register`, { token })).status, 200);
  const play = await srv.post(`/api/tournaments/${registering.id}/play`, { token });
  assert.equal(play.status, 409, JSON.stringify(play.data));
  const listed = (await srv.get(`/api/tournaments/${registering.id}`)).data.players.filter((p) => p.isBot).map((p) => p.nick);
  assert.deepEqual(listed, showcaseRegistrants(registering).map((r) => r.nick));

  // A started event seats exactly the bots its lobby listed.
  const running = rows.find((t) => phaseOf(t, Date.now()) === 'running');
  const seated = (await srv.get(`/api/tournaments/${running.id}`)).data.players.map((p) => p.nick).sort();
  assert.deepEqual(seated, showcaseRegistrants(running).map((r) => r.nick).sort());
  srv.makeDue(registering.id);
  let started;
  for(let i=0;i<50;i++){
    started=await srv.get(`/api/tournaments/${registering.id}`);
    if(started.data.tournament.status==='running')break;
    await sleep(100);
  }
  assert.equal(started.data.tournament.status,'running');
  assert.equal(started.data.players.filter(p=>p.isBot).length,12,'a pre-registered human must not reduce the promised twelve-bot field');
  assert.equal(started.data.players.filter(p=>!p.isBot).length,1);

});

test('demo events pay no prize money', async () => {
  const rows = await showcaseRows();
  for (const t of rows) assert.equal(t.buyin + t.fee + t.gtd, 0, t.id);
});
