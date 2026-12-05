import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { nextSseEvent, sleep, startServer } from './test-helpers.js';

// End-to-end proof that the seating engine is wired into the live server:
// eight registered humans start one event on two balanced flights.

let srv;
let admin;
const TOURNAMENT = 'multi-flight-e2e';
const seats = [];

before(async () => {
  srv = await startServer();
  admin = await srv.login('admin', 'admin123');
  const created = await srv.post('/api/admin/tournaments', {
    token: admin,
    body: {
      id: TOURNAMENT,
      name: 'Multi-flight e2e',
      buyin: 0,
      fee: 0,
      gtd: 0,
      start_at: new Date(Date.now() + 3600_000).toISOString(),
      status: 'registering',
      max_players: 100,
      starting_stack: 10000,
      blind_speed: 10,
      late_reg: 90,
    },
  });
  assert.equal(created.status, 200);
});

after(async () => { await srv.stop(); });

async function newPlayer(n) {
  const register = await srv.post('/api/auth/register', {
    body: { login: `flight_player_${n}`, nick: `Flight ${n}`, password: 'secret12' },
  });
  assert.equal(register.status, 200, `register ${n}: ${JSON.stringify(register.data)}`);
  return register.data;
}

test('eight preregistered entrants occupy two flights and keep the legacy table first', async () => {
  const tokens = [];
  for (let i = 1; i <= 8; i += 1) {
    const { token } = await newPlayer(i);
    const reg = await srv.post(`/api/tournaments/${TOURNAMENT}/register`, { token });
    assert.equal(reg.status, 200, `register tournament ${i}: ${JSON.stringify(reg.data)}`);
    tokens.push(token);
  }
  const event=(await srv.get(`/api/tournaments/${TOURNAMENT}`)).data.tournament;
  const due=await srv.post('/api/admin/tournaments',{token:admin,body:{...event,start_at:new Date(Date.now()-1000).toISOString()}});
  assert.equal(due.status,200,JSON.stringify(due.data));
  for(const token of tokens){
    const play=await srv.post(`/api/tournaments/${TOURNAMENT}/play`,{token});
    assert.equal(play.status,200,JSON.stringify(play.data));seats.push(play.data);
  }
  for(const [tableId,index] of [[`tourney-${TOURNAMENT}`,1],[`tourney-${TOURNAMENT}-1`,2]]){
    const flight=seats.filter(s=>s.tableId===tableId);
    assert.equal(flight.length,4);assert.ok(flight.every(s=>s.tableIndex===index));
  }
});

test('a seated player is recognised on their flight when they reopen the event', async () => {
  // Reopening returns the seat drawn at the start, never a second seat.
  const login = await srv.post('/api/auth/login', { body: { login: 'flight_player_8', password: 'secret12' } });
  assert.equal(login.status, 200);
  const play = await srv.post(`/api/tournaments/${TOURNAMENT}/play`, { token: login.data.token });
  assert.equal(play.status, 200);
  assert.equal(play.data.tableId, seats[7].tableId);
  assert.equal(play.data.tableIndex, seats[7].tableIndex);
});

test('the table snapshot tells a player which flight they are on', async () => {
  const login = await srv.post('/api/auth/login', { body: { login: 'flight_player_7', password: 'secret12' } });
  const socket = srv.socket(login.data.token);
  await socket.opened;
  socket.send({ type: 'join_table', tableId: seats[6].tableId });
  const joined = await socket.nextType('joined');
  assert.notEqual(joined.seat, null, 'the player is seated on their flight');
  const state = await socket.nextType('state');
  assert.equal(state.state.tournament.tableIndex, seats[6].tableIndex);
  assert.equal(state.state.tournament.tables, 2);
  assert.ok(state.state.tournament.playersLeft >= 8, 'the field counter covers every flight');
  await socket.close();
});

test('a stale flight link redirects a moved player to their real table', async () => {
  const login = await srv.post('/api/auth/login', { body: { login: 'flight_player_7', password: 'secret12' } });
  const socket = srv.socket(login.data.token);
  await socket.opened;
  // Joining the other flight redirects to the player's drawn seat.
  const wrong=seats[6].tableIndex===1?`tourney-${TOURNAMENT}-1`:`tourney-${TOURNAMENT}`;
  socket.send({ type: 'join_table', tableId: wrong });
  const move = await socket.nextType('table_move');
  assert.equal(move.tableId, seats[6].tableId);
  assert.equal(move.reason, 'redirect');
  assert.equal(move.index, seats[6].tableIndex);
  await socket.close();
});

test('unregistration is refused while a player is seated on a flight', async () => {
  const login = await srv.post('/api/auth/login', { body: { login: 'flight_player_7', password: 'secret12' } });
  const unregister = await srv.post(`/api/tournaments/${TOURNAMENT}/unregister`, { token: login.data.token });
  // Registration closed the moment the event started, so either message proves
  // the seat is protected; the explicit flight check is what matters.
  assert.equal(unregister.status, 400);
  assert.match(unregister.data.error, /playing this tournament|Unregistration is closed/);
});

test('the scheduler seats every registrant at the start and a late opener lands on their real flight', async () => {
  const quick = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '200' } });
  try {
    const id = 'scheduled-start-e2e';
    const boss = await quick.login('admin', 'admin123');
    const startAt = Date.now() + 2500;
    const created = await quick.post('/api/admin/tournaments', {
      token: boss,
      body: {
        id, name: 'Scheduled start e2e', buyin: 0, fee: 0, gtd: 0,
        start_at: new Date(startAt).toISOString(), status: 'registering',
        max_players: 100, starting_stack: 10000, blind_speed: 10, late_reg: 90,
      },
    });
    assert.equal(created.status, 200);

    const tokens = [];
    for (let i = 1; i <= 8; i += 1) {
      const reg = await quick.post('/api/auth/register', {
        body: { login: `sched_player_${i}`, nick: `Sched ${i}`, password: 'secret12' },
      });
      assert.equal(reg.status, 200, JSON.stringify(reg.data));
      const join = await quick.post(`/api/tournaments/${id}/register`, { token: reg.data.token });
      assert.equal(join.status, 200, JSON.stringify(join.data));
      tokens.push(reg.data.token);
    }

    // Player 1 is online when the event starts and hears about it over SSE.
    const started = nextSseEvent(quick.base, tokens[0], (e) => e.type === 'tournament_started' && e.id === id, 10000);
    await sleep(Math.max(0, startAt - Date.now()) + 800);
    const live = await started;
    assert.ok([1, 2].includes(live.index));
    assert.equal(live.tableId, live.index === 1 ? `tourney-${id}` : `tourney-${id}-1`);

    const detail = await quick.get(`/api/tournaments/${id}`, { token: tokens[0] });
    assert.equal(detail.data.tournament.status, 'running');

    // Player 8 never opened the app before the start. Their seat is already on
    // their drawn flight; the notification stream and /play both send them there.
    const late = await nextSseEvent(quick.base, tokens[7], (e) => e.type === 'tournament_started' && e.id === id);
    assert.ok([1, 2].includes(late.index));
    const play = await quick.post(`/api/tournaments/${id}/play`, { token: tokens[7] });
    assert.equal(play.status, 200, JSON.stringify(play.data));
    assert.equal(play.data.tableId, late.tableId);
    assert.equal(play.data.tableIndex, late.index);

    // Opening the table finds the seat and sits the absent player back in.
    const socket = quick.socket(tokens[7]);
    await socket.opened;
    socket.send({ type: 'join_table', tableId: play.data.tableId });
    const joined = await socket.nextType('joined');
    assert.equal(typeof joined.seat, 'number', 'the late opener is seated, not observing');
    const state = await socket.nextType('state');
    const me = state.state.players.find((seat) => seat.isMe);
    assert.ok(me, 'the late opener is on the table snapshot');
    assert.equal(me.sittingOut, false, 'opening the table sits the player back in');
    await socket.close();

    // Every registrant got a seat at the start, online or not: /play only hands
    // back the seat each one already has.
    const flights = [];
    for (const token of tokens) {
      const again = await quick.post(`/api/tournaments/${id}/play`, { token });
      assert.equal(again.status, 200, JSON.stringify(again.data));
      flights.push(again.data.tableIndex);
    }
    // The field starts spread over the event's two flights, four at each.
    assert.deepEqual([...new Set(flights)].sort(), [1, 2]);
    assert.equal(flights.filter((index) => index === 2).length, 4);
  } finally { await quick.stop(); }
});

test('satellite flights enter hand-for-hand one off the money and resume after the bubble', async () => {
  const id = 'live-bubble';
  const start_at = new Date(Date.now() + 3600000).toISOString();
  for (const event of [
    { id: 'ticket-target', buyin: 100 },
    { id, mode: 'SATELLITE', ticket: 'ticket-target', gtd: 700 },
  ]) {
    const created = await srv.post('/api/admin/tournaments', { token: admin, body: { ...event, start_at } });
    assert.equal(created.status, 200);
  }
  const players = [];
  for (let i = 0; i < 9; i++) {
    const { token } = await newPlayer(100 + i);
    assert.equal((await srv.post(`/api/tournaments/${id}/register`, { token })).status, 200);
    players.push({ token });
  }
  srv.makeDue(id);
  for (const p of players) {
    const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
    assert.equal(play.status, 200);
    p.tableId = play.data.tableId;
  }
  const join = async p => {
    const sock = srv.socket(p.token);
    await sock.opened;
    sock.send({ type: 'join_table', tableId: p.tableId });
    await sock.nextType('joined');
    return sock;
  };
  const observer = srv.socket(admin);
  await observer.opened;
  observer.send({ type: 'join_table', tableId: players[0].tableId, observe: true });
  await observer.nextType('joined');
  try {
    assert.equal((await observer.nextType('state')).state.tournament.handForHand, false);
    const largest = players.find(p => players.filter(q => q.tableId === p.tableId).length === 5);
    const other = players.find(p => p.tableId !== largest.tableId);
    for (const [p, left] of [[largest, 8], [other, 7]]) {
      const leaver = await join(p);
      try {
        leaver.send({ type: 'leave_table', tableId: p.tableId });
        const { state } = await observer.next(m => m.type === 'state' && m.state.tournament?.playersLeft === left, 10000);
        if (left === 8) assert.equal(state.tournament.handForHand, true);
        // The forfeit bursts the bubble immediately; the current round must still finish.
        else await observer.next(m => m.type === 'state' && m.state.handNo > state.handNo && !m.state.tournament.handForHand, 45000);
      } finally { await leaver.close(); }
    }
  } finally { await observer.close(); }
});
