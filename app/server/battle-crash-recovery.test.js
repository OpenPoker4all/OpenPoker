import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb, sleep } from './test-helpers.js';

test('Battle hand history and checkpoint agree after abrupt process loss', {timeout: 90000}, async () => {
  const env = { DANGG_PLAY_ROTATION: '1', DANGG_PLAY_ROTATION_FORMATS: 'battle',
    GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' };
  let srv = await startServer({ env });
  const { dataDir } = srv;
  const db = openFixtureDb(dataDir);
  try {
    const first = db.prepare("SELECT tournament_id AS id FROM hands WHERE tournament_id LIKE 'play-rotation-%' ORDER BY id LIMIT 1");
    for (let i = 0; i < 3000 && !first.get(); i++) await sleep(10);
    const id = first.get()?.id;
    assert.ok(id, 'scheduled Battle dealt a hand');
    await srv.stop('SIGKILL');
    const history = () => db.prepare('SELECT table_id,hand_no,players FROM hands WHERE tournament_id=? ORDER BY id').all(id);
    const hands = history();
    const snapshot = JSON.parse(db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(id).state);
    const expected = new Map(db.prepare("SELECT user_id FROM transactions WHERE tournament_id=? AND kind='tourney_buyin'").all(id).map(r => [r.user_id, 1000]));
    assert.equal(expected.size, 18);
    for (const hand of hands) {
      for (const p of JSON.parse(hand.players)) expected.set(p.id, p.stack);
    }
    const restored = new Map(snapshot.finished.map(p => [p.id, 0]));
    for (const flight of snapshot.flights) {
      for (const p of flight.players) restored.set(p.id, p.stack);
    }
    assert.deepEqual(restored, expected);
    srv = await startServer({ env, dataDir });
    for (let i = 0; i < 300 && history().length === hands.length; i++) await sleep(100);
    const resumed = history();
    assert.ok(resumed.length > hands.length, 'play resumed');
    assert.equal(new Set(resumed.map(h => h.table_id + '#' + h.hand_no)).size, resumed.length);
  } finally {
    await srv.stop();
    db.close();
  }
});
