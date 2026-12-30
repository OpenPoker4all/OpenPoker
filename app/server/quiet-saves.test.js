// SPDX-License-Identifier: AGPL-3.0-only
// The game waits for the disk on every save, so a change that is none must not be one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createProductEvents } from './product-events.js';
import { openFixtureDb, startServer } from './test-helpers.js';

test('taking a seat and leaving with nobody waiting does not save the waiting list', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const token = await srv.login('admin', 'admin123');
  const { data } = await srv.get('/api/lobby', { token });
  const table = data.tables.find((row) => row.game === 'holdem');
  const socket = srv.socket(token);
  await socket.opened;
  socket.send({ type: 'join_table', tableId: table.id, buyin: table.min_buyin });
  assert.notEqual((await socket.nextType('joined')).seat, null);
  socket.send({ type: 'leave_table', tableId: table.id, acknowledge: true });
  await socket.nextType('table_left');
  const db = openFixtureDb(srv.dataDir);
  try { assert.equal(db.prepare('SELECT count(*) AS n FROM waitlist_state').get().n, 0); } finally { db.close(); }
});

test('usage events are stored without waiting for the disk, and the setting is put back', () => {
  const db = new DatabaseSync(':memory:');
  const levels = [];
  db.function('note_level', () => { levels.push(db.prepare('PRAGMA synchronous').get().synchronous); return 1; });
  const events = createProductEvents(db);
  db.exec('CREATE TEMP TRIGGER seen AFTER INSERT ON product_events BEGIN SELECT note_level(); END');
  const before = db.prepare('PRAGMA synchronous').get().synchronous;
  assert.equal(events.record('hand_completed', { properties: { table_id: 't', pot: 5, rake: 0 } }), true);
  assert.deepEqual(levels, [1]);
  assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, before);
  assert.equal(db.prepare('SELECT count(*) AS n FROM product_events').get().n, 1);
});
