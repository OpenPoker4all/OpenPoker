import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const TARGET = 'live-target';
const SATELLITE = 'live-satellite';

/**
 * Two players enter a free two-seat satellite bound to `TARGET` and go all-in every hand until
 * it finishes. `beforeStart(users)` runs once both are registered, before the satellite starts.
 */
async function playSatellite(srv, sockets, { target = {}, beforeStart = async () => {} } = {}) {
  const admin = await srv.login('admin', 'admin123');
  const sourceStart = Date.now() + 60_000;
  const targetStart = sourceStart + 3_600_000;
  const base = { buyin: 0, fee: 0, gtd: 0, status: 'registering', max_players: 2, starting_stack: 200, blind_speed: 5, late_reg: 0, play_money: 1 };
  for (const body of [
    { ...base, id: TARGET, name: 'Live Target', mode: 'STANDARD', start_at: new Date(targetStart).toISOString(), ...target },
    { ...base, id: SATELLITE, name: 'Live Satellite', mode: 'SATELLITE', ticket: 'Live Target', target_tournament_id: TARGET, start_at: new Date(sourceStart).toISOString() },
  ]) {
    const made = await srv.post('/api/admin/tournaments', { token: admin, body });
    assert.equal(made.status, 200, JSON.stringify(made.data));
  }
  const users = [];
  for (let i = 1; i <= 2; i++) {
    const created = await srv.post('/api/auth/register', { body: { login: `live_sat_${i}`, nick: `Live Sat ${i}`, password: 'secret12' } });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    users.push(created.data);
    const joined = await srv.post(`/api/tournaments/${SATELLITE}/register`, { token: created.data.token });
    assert.equal(joined.status, 200, JSON.stringify(joined.data));
  }
  await beforeStart(users);
  const clock = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  clock.exec('PRAGMA busy_timeout = 5000');
  try { clock.prepare("UPDATE tournaments SET start_at=datetime('now','-1 second') WHERE id=?").run(SATELLITE); }
  finally { clock.close(); }
  let running;
  for (let i = 0; i < 100; i++) {
    running = await srv.get(`/api/tournaments/${SATELLITE}`);
    if (running.data?.tournament?.status === 'running') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(running.data.tournament.status, 'running');
  for (const user of users) {
    const play = await srv.post(`/api/tournaments/${SATELLITE}/play`, { token: user.token });
    assert.equal(play.status, 200, JSON.stringify(play.data));
    const socket = srv.socket(user.token); sockets.push(socket); await socket.opened;
    const acted = new Set();
    socket.ws.on('message', raw => {
      const message = JSON.parse(String(raw)), state = message.state;
      if (message.type !== 'state' || state.id !== play.data.tableId) return;
      const me = state.players.find(player => player.isMe), key = `${state.handNo}:${state.turnNo}`;
      if (!me || state.actor !== me.id || acted.has(key) || state.tournament?.winner) return;
      acted.add(key);
      socket.send({ type: 'action', tableId: play.data.tableId, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
    });
    socket.send({ type: 'join_table', tableId: play.data.tableId });
    await socket.next(message => message.type === 'joined');
  }

  let detail;
  for (let i = 0; i < 300; i++) {
    detail = await srv.get(`/api/tournaments/${SATELLITE}`);
    if (detail.data?.tournament?.status === 'completed') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(detail.data.tournament.status, 'completed');
  assert.deepEqual(detail.data.players.map(player => player.rank), [1, 2]);
  const [winner, loser] = detail.data.players;
  assert.equal(winner.ticket, 'Live Target');
  return { users, winner, loser };
}

test('a played satellite final saves both places and auto-registers its winner in the bound target', { timeout: 60000 }, async () => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const sockets = [];
  try {
    const { winner, users } = await playSatellite(srv, sockets);
    const socket = srv.socket(users.find(u => u.user.id === winner.id).token);
    sockets.push(socket);
    await socket.opened;
    socket.send({ type: 'join_table', tableId: 'tourney-' + SATELLITE, rejoin: true });
    const { finish } = await socket.next(m => m.type === 'tournament_finish', 3000);
    assert.equal(finish.id, winner.id);
    assert.equal(finish.ticket, 'Live Target');
    assert.equal(finish.seatStatus, 'registered');
    assert.equal(finish.targetId, TARGET);
    for (const user of users) {
      const result = (await srv.get('/api/tournaments/'+SATELLITE,{token:user.token})).data;
      assert.equal(result.satelliteSeatOutcome?.status, user.user.id===winner.id ? 'registered' : undefined);
    }
    assert.equal((await srv.get('/api/tournaments/'+SATELLITE)).data.satelliteSeatOutcome, undefined);
    const target = await srv.get(`/api/tournaments/${TARGET}`);
    assert.deepEqual(target.data.players.map(player => player.id), [winner.id]);
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      assert.ok(db.prepare('SELECT 1 FROM hands WHERE tournament_id=?').get(SATELLITE), 'final hand was saved');
      assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND tournament_id=? AND kind='tourney_buyin'").get(winner.id, TARGET).n, 0);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(TARGET, winner.id).n, 1);
      assert.equal(db.prepare('SELECT status FROM satellite_target_receipts WHERE source_tournament_id=? AND user_id=?').get(SATELLITE, winner.id).status, 'registered');
    } finally { db.close(); }
  } finally {
    await Promise.all(sockets.map(socket => socket.close()));
    await srv.stop();
  }
});

test('a satellite winner who had already paid for the target is refunded and plays on the ticket', { timeout: 60000 }, async () => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const sockets = [];
  try {
    const chips = async (user) => (await srv.get('/api/me', { token: user.token })).data.user.play_chips;
    const paid = new Map();
    const { users, winner, loser } = await playSatellite(srv, sockets, {
      target: { buyin: 1000, fee: 100 },
      beforeStart: async (entered) => {
        for (const user of entered) {
          const before = await chips(user);
          const joined = await srv.post(`/api/tournaments/${TARGET}/register`, { token: user.token });
          assert.equal(joined.status, 200, JSON.stringify(joined.data));
          paid.set(user.user.id, { before, after: await chips(user) });
          assert.ok(paid.get(user.user.id).after < before, 'the target entry was paid for');
        }
      },
    });
    const byId = (id) => users.find((user) => user.user.id === id);
    assert.equal(await chips(byId(winner.id)), paid.get(winner.id).before, 'the winner has the whole entry back');
    assert.equal(await chips(byId(loser.id)), paid.get(loser.id).after, 'the other player keeps the entry they paid for');

    const target = await srv.get(`/api/tournaments/${TARGET}`);
    assert.deepEqual(target.data.players.map(player => player.id).sort(), [winner.id, loser.id].sort(), 'both still hold one seat each');
    assert.equal(target.data.tournament.entrants, 2);
    const locked = await srv.post(`/api/tournaments/${TARGET}/unregister`, { token: byId(winner.id).token });
    assert.equal(locked.status, 409, 'a seat won through a satellite cannot be given up');

    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      assert.match(db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(TARGET, winner.id).entry_id, /^satellite:/);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND tournament_id=? AND kind='tourney_refund'").get(winner.id, TARGET).n, 1);
      assert.equal(db.prepare("SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE user_id=? AND currency='TICKET' AND kind IN ('satellite_win','satellite_target_redeem')").get(winner.id).n, 0, 'the ticket won was used for the seat');
      assert.equal(db.prepare('SELECT status FROM satellite_target_receipts WHERE source_tournament_id=? AND user_id=?').get(SATELLITE, winner.id).status, 'registered');
      assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND tournament_id=? AND kind='tourney_refund'").get(loser.id, TARGET).n, 0);
    } finally { db.close(); }
  } finally {
    await Promise.all(sockets.map(socket => socket.close()));
    await srv.stop();
  }
});
