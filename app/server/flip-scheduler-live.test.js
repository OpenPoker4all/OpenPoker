import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from './test-helpers.js';
import { registerFlipPlayFlights } from './flip-play-money.js';

test('opted-in server starts a paid Flip, deals a flight, and restores it without duplicates', { timeout: 30000 }, async () => {
  let srv = await startServer({ env: { GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const db = new DatabaseSync(`${srv.dataDir}/ggpoker.db`);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const users = [];
    for (let i = 0; i < 9; i++) {
      const guest = await srv.post('/api/auth/guest', { body: {} });
      assert.equal(guest.status, 200);
      users.push(guest.data.user.id);
      db.prepare('UPDATE users SET balance=100000 WHERE id=?').run(guest.data.user.id);
    }
    const id = `flip-live-${process.pid}`;
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    const past = new Date(Date.now() - 70 * 60_000).toISOString();
    db.prepare(`INSERT INTO tournaments
      (id,name,game,buyin,fee,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,format,mode,ruleset,chip_economy,enabled)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, 'Live Flip acceptance', 'holdem', 100, 10, future, 'registering', 12, 0, 1000, 5, 90, 'NLH', 'STANDARD', 'play_flip_go', 0, 1);
    for (const userId of users) registerFlipPlayFlights(db, id, userId, [1], 1);
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(past, id);
    let running;
    for (let i = 0; i < 100; i++) {
      running = db.prepare('SELECT status FROM tournaments WHERE id=?').get(id)?.status;
      if (running === 'running') break;
      await sleep(100);
    }
    assert.equal(running, 'running');
    assert.equal(db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(id)?.stage, 'multi');
    let tables = 0;
    for (let i = 0; i < 100; i++) {
      tables = db.prepare('SELECT COUNT(*) n FROM flip_event_tables WHERE event=?').get(id).n;
      if (tables > 0) break;
      await sleep(100);
    }
    assert.equal(tables, 2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_players p JOIN flip_sessions s ON s.id=p.session_id JOIN flip_event_tables t ON t.session=s.id WHERE t.event=?').get(id).n, 9);
    const lobby = async () => {
      const { status, data } = await srv.get('/api/tournaments/' + id);
      assert.equal(status, 200);
      return { players: data.players.map(p => p.id).sort((a, b) => a - b), tables: data.tables.length, clock: data.clock };
    };
    const before = await lobby();
    assert.deepEqual(before, { players: users.toSorted((a, b) => a - b), tables: 2, clock: null });
    await srv.stop('SIGTERM');
    srv = await startServer({ dataDir: srv.dataDir, env: { GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
    await sleep(350);
    assert.deepEqual(await lobby(), before, 'a restart keeps the players and tables in the lobby');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_event_tables WHERE event=?').get(id).n, 2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_event_state WHERE event=?').get(id).n, 1);
  } finally {
    db.close();
    await srv.stop();
  }
});
