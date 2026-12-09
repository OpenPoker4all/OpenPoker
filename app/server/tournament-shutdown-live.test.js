// A deploy (SIGTERM) must not forfeit seated tournament entries: the room snapshot brings
// the players back after the restart, and their entry must still be good for a payout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sleep, startServer } from './test-helpers.js';

test('a graceful restart keeps a seated player in the event with their entry intact', async () => {
  let srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const { dataDir } = srv;
  try {
    const admin = await srv.login('admin', 'admin123');
    const created = await srv.post('/api/admin/tournaments', {
      token: admin,
      body: { id: 'restart-1', name: 'restart-1', buyin: 0, fee: 0, gtd: 0, start_at: new Date(Date.now() + 1500).toISOString(), status: 'registering', max_players: 100, starting_stack: 10000, blind_speed: 10, late_reg: 60, entrants: 0 },
    });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    const signup = await srv.post('/api/auth/register', { body: { login: 'restart_p', nick: 'RestartP', password: 'secret12' } });
    const token = signup.data.token;
    assert.equal((await srv.post('/api/tournaments/restart-1/register', { token })).status, 200);
    let lobby;
    for (let i = 0; i < 60; i += 1) {
      lobby = (await srv.get('/api/tournaments/restart-1')).data;
      if (lobby.tournament.status === 'running' && lobby.players.length > 1) break;
      await sleep(100);
    }
    assert.equal(lobby.tournament.status, 'running');
    // Take the seat over a socket, as a real player does.
    const play = await srv.post('/api/tournaments/restart-1/play', { token });
    assert.equal(play.status, 200, JSON.stringify(play.data));
    const sock = srv.socket(token);
    await sock.opened;
    sock.send({ type: 'join_table', tableId: play.data.tableId });
    await sock.nextType('joined');
    await sleep(300);
    await sock.close();

    await srv.stop('SIGTERM');
    const db = new DatabaseSync(join(dataDir, 'ggpoker.db'), { readOnly: true });
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const forfeits = db.prepare("SELECT COUNT(*) n FROM transactions WHERE memo LIKE '%forfeited%'").get().n;
      assert.equal(forfeits, 0, 'the restart forfeited a seated entry');
    } finally { db.close(); }

    srv = await startServer({ dataDir, env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
    const after = (await srv.get('/api/tournaments/restart-1')).data;
    assert.equal(after.tournament.status, 'running');
    assert.ok(after.players.some((p) => p.nick === 'RestartP'), 'the player is back in the event');
  } finally {
    await srv.stop();
  }
});
