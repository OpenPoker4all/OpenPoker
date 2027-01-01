import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, sleep } from './test-helpers.js';

test('Go entry durably snapshots qualifying stacks before the first hand settles', async () => {
  const clock = join(tmpdir(), `dangg-go-clock-${process.pid}.mjs`);
  // SQLite checks session expiry against wall time. Freeze today's UTC midnight
  // so the Flight H cutoff stays exact without eventually expiring every signup.
  const cutoff = new Date().setUTCHours(0, 0, 0, 0);
  writeFileSync(clock, `Date.now = () => ${cutoff};\n`);
  const srv = await startServer({ env: {
    GGPOKER_TOURNEY_SCHEDULER_MS: '50',
    NODE_OPTIONS: `--import=${clock}`,
  }});
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  const id = 'go-durable-entry';
  try {
    db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,max_players,start_at,status,enabled,starting_stack,blind_speed,play_money,chip_economy) VALUES(?, 'Durable Go','holdem','play_flip_go',100,0,9,?,'registering',1,10000,8,1,0)").run(id, new Date(cutoff + 86400000).toISOString());
    const users = [];
    for (let i = 0; i < 9; i++) {
      const signup = await srv.post('/api/auth/register', { body: { login: `godurable${i}`, nick: `Go durable ${i}`, password: 'disposable-pass' } });
      assert.equal(signup.status, 200, JSON.stringify(signup.data));
      users.push(signup.data.user.id);
      db.prepare('UPDATE users SET balance=1000000 WHERE id=?').run(users[i]);
      const stacks = i === 0 ? 5 : 1;
      const registered = await srv.post(`/api/tournaments/${id}/register`, { token: signup.data.token, body: { flight: 8, stacks } });
      assert.equal(registered.status, 200, JSON.stringify(registered.data));
    }
    db.prepare("UPDATE tournaments SET status='running',start_at=? WHERE id=?").run(new Date(cutoff - 55 * 60000).toISOString(), id);
    db.prepare('INSERT INTO flip_event_state(event,stage) VALUES(?,?)').run(id, 'multi');
    for (let i = 0; i < 100 && !db.prepare('SELECT 1 FROM tourney_state WHERE tournament_id=?').get(id); i++) await sleep(50);
    const saved = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(id);
    assert.ok(saved, 'Go entry must create a durable room snapshot');
    const state = JSON.parse(saved.state);
    const players = state.flights.flatMap(f => f.players);
    assert.equal(players.length, 9);
    assert.deepEqual(new Map(players.map(p => [p.id, p.stack])), new Map(users.map((uid, i) => [uid, i === 0 ? 5000 : 1000])));
    assert.equal(players.reduce((sum, p) => sum + p.stack, 0), 13000);
    assert.equal(state.finished.length, 0);
    // The scheduler writes the room snapshot inside seatGo, then marks Go
    // active in its next statement. This test reads from another connection.
    const stage = () => db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(id)?.stage;
    for (const until = Date.now()+5000; stage()==='multi' && Date.now()<until;) await sleep(20);
    assert.equal(stage(), 'go_skipped');
    const lobby = await srv.get('/api/tournaments/' + id);
    assert.equal(lobby.status, 200);
    assert.equal(lobby.data.tournament.go_starts_at, cutoff,
      'public Go time must match actual seating at the Flight H cutoff');
    const outsider = await srv.post('/api/auth/register', {body:{login:'outsidego',nick:'Outside Go',password:'disposable-pass'}});
    assert.equal(outsider.status,200);
    const {user,token}=outsider.data;
    db.prepare('UPDATE users SET balance=1000000 WHERE id=?').run(user.id);
    const denied=await srv.post('/api/tournaments/'+id+'/register',{token,body:{flight:8,stacks:1}});
    assert.equal(denied.status,409,JSON.stringify(denied.data));
    assert.match(denied.data.error,/closed/i);
    const play=await srv.post('/api/tournaments/'+id+'/play',{token});
    assert.equal(play.status,403,JSON.stringify(play.data));
    assert.equal(db.prepare('SELECT balance FROM users WHERE id=?').get(user.id).balance,1000000);
    assert.equal(db.prepare('SELECT count(*) n FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(id,user.id).n,0);
  } finally {
    db.close();
    await srv.stop();
    rmSync(srv.dataDir, { recursive: true, force: true });
    rmSync(clock, { force: true });
  }
});
