import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import fixture from './fixtures/rotation-20261129.json' with { type: 'json' };
import { startServer } from './test-helpers.js';

test('completed target-stack API projects all six players from replayed saved hands', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const event = fixture.find(row => row.id.endsWith('997763'));
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: event.id, name: 'Target Stack Replay', buyin: 0, fee: 0, gtd: 0,
      start_at: new Date(Date.now() + 3600000).toISOString(), status: 'registering', max_players: 6,
      starting_stack: 1000, blind_speed: 8, late_reg: 0, mode: 'SATELLITE', ticket: 'target_stack:1800', play_money: 1,
    } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      db.prepare("UPDATE tournaments SET status='completed',entrants=6 WHERE id=?").run(event.id);
      const insert = db.prepare(`INSERT INTO hands(hand_id,tournament_id,hand_no,table_id,table_name,game,players,board,pot,result,actions,meta)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const [index, hand] of event.hands.entries()) insert.run(hand.hand_id, event.id, index + 1, hand.table_id, 'Replay', 'holdem',
        JSON.stringify(hand.players), '', hand.pot, JSON.stringify(hand.result || {}), '[]', JSON.stringify(hand.meta || {}));
    } finally { db.close(); }
    const detail = await srv.get(`/api/tournaments/${event.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.players.length, 6);
    assert.equal(detail.data.players.filter(player => player.finish === 'Qualified').length, 3);
    assert.deepEqual(new Set(detail.data.players.map(player => player.id)), new Set([4, 5, 6, 7, 8, 9]));
    assert.deepEqual(detail.data.players.filter(player => player.finish !== 'Qualified').map(player => player.rank).sort(), [4, 5, 6]);
  } finally { await srv.stop(); }
});
