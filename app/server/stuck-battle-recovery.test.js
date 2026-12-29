import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb, sleep } from './test-helpers.js';
import { runDailyIntegrityAudit } from '../tools/daily-integrity-audit.mjs';

const HOUR = 3600_000;

// On 12 December 2026 restarts saved three Battle events after their tables had closed. With no
// seats left such an event can never finish, so the administrator's cancel has to end it.
test('a Battle whose saved seats were lost is ended and refunded once by the admin cancel', { timeout: 90000 }, async () => {
  const env = { DANGG_PLAY_ROTATION: '1', DANGG_PLAY_ROTATION_FORMATS: 'battle', GGPOKER_TOURNEY_SCHEDULER_MS: '100' };
  let srv = await startServer({ env });
  const { dataDir } = srv;
  const db = openFixtureDb(dataDir);
  try {
    const saved = db.prepare("SELECT tournament_id AS id, state FROM tourney_state WHERE tournament_id LIKE 'play-rotation-cover-%' LIMIT 1");
    for (let i = 0; i < 300 && !saved.get(); i += 1) await sleep(100);
    assert.ok(saved.get(), 'a Battle cover is running and saved');
    await srv.stop('SIGKILL');

    const { id, state } = saved.get();
    const emptied = JSON.parse(state);
    db.prepare('UPDATE tourney_state SET state=? WHERE tournament_id=?')
      .run(JSON.stringify({ ...emptied, flights: emptied.flights.map((flight) => ({ ...flight, players: [] })) }), id);
    const longAgo = new Date(Date.now() - 48 * HOUR).toISOString();
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(longAgo, id);

    srv = await startServer({ env, dataDir });
    await sleep(1500);
    const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status;
    const reportedStuck = () => runDailyIntegrityAudit(db).anomalies
      .some((a) => a.code === 'stuck_running_tournament' && a.detail.includes(id));
    assert.equal(status(), 'running', 'an event without seats does not end by itself');
    assert.equal(reportedStuck(), true);

    const admin = await srv.login('admin', 'admin123');
    const cancel = await srv.post(`/api/admin/tournaments/${id}/cancel`, { token: admin, body: { startAt: longAgo } });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
    assert.equal(cancel.data.refunded, 18);
    assert.equal(status(), 'completed');
    assert.equal(reportedStuck(), false);
    const refunds = db.prepare("SELECT COUNT(*) n, COUNT(DISTINCT user_id) players, SUM(amount) total FROM transactions WHERE tournament_id=? AND kind='tourney_refund'").get(id);
    assert.deepEqual({ ...refunds }, { n: 18, players: 18, total: 1800 }, 'every entrant gets the whole entry back');
    assert.equal((await srv.post(`/api/admin/tournaments/${id}/cancel`, { token: admin })).status, 409, 'a second cancel refunds nothing');
  } finally {
    await srv.stop();
    db.close();
  }
});
