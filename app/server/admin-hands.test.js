// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backfillHandIndex, ensureHandIndex, recentHandsOf, searchHands, storedHand } from './admin-hands.js';
import { createReadLog } from './admin-history.js';
import { checkDatabase, copyDatabase } from './database-files.js';

const newDb = (file = ':memory:') => {
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE hands (id INTEGER PRIMARY KEY AUTOINCREMENT, hand_no INTEGER, table_id TEXT, table_name TEXT, game TEXT, players TEXT, board TEXT, pot INTEGER,
    result TEXT, tournament_id TEXT, actions TEXT, hand_id TEXT, meta TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE users (id INTEGER PRIMARY KEY, nick TEXT, login TEXT); INSERT INTO users VALUES (1,'Ann','ann'),(2,'Ben','ben');
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY, actor TEXT, action TEXT, detail TEXT)`);
  return db;
};
const add = (db, players) => db.prepare('INSERT INTO hands (hand_no,table_id,table_name,game,players,pot) VALUES (1,?,?,?,?,1)').run('t', 'T', 'holdem', players);
const search = (db, player) => searchHands(db, { player, limit: 50 }).hands.map((hand) => hand.id);

test('older hands are indexed step by step, newer ones at once, and pruned ones leave the index', () => {
  const db = newDb();
  for (let i = 0; i < 25; i++) add(db, JSON.stringify([{ id: i % 2 ? 1 : 2, nick: 'x' }]));
  ensureHandIndex(db); ensureHandIndex(db); // A restart changes nothing.
  add(db, '[{"id":1,"nick":"Ann"},{"id":1,"nick":"Ann"}]');
  assert.deepEqual(search(db, 'ann'), [26]);
  const left = [];
  do left.push(backfillHandIndex(db, 10)); while (left.at(-1));
  assert.deepEqual(left, [15, 5, 0]);
  assert.equal(backfillHandIndex(db, 10), 0);
  assert.equal(search(db, 'ann').length, 13);
  db.exec('DELETE FROM hands WHERE id > 20');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM hand_players WHERE hand_row > 20').get().n, 0);
});

test('long gaps left by pruned hands do not slow the indexing of older ones', () => {
  const db = newDb();
  add(db, '[{"id":1}]'); db.exec("UPDATE sqlite_sequence SET seq = 5000000"); add(db, '[{"id":1}]');
  ensureHandIndex(db);
  assert.equal(backfillHandIndex(db, 10), 0);
  assert.deepEqual(search(db, 'ann'), [5000001, 1]);
});

test('recent hands of a person are the same before, during and after indexing', () => {
  const db = newDb();
  for (let i = 0; i < 30; i++) add(db, JSON.stringify([{ id: i % 3 ? 1 : 12, nick: 'x' }]));
  const numbers = () => recentHandsOf(db, 1, 5).length + recentHandsOf(db, 12, 50).length;
  assert.equal(numbers(), 15);
  ensureHandIndex(db); assert.equal(numbers(), 15);
  while (backfillHandIndex(db, 10)) assert.equal(numbers(), 15);
  assert.equal(numbers(), 15);
});

test('a hand with unreadable players is still saved and listed', () => {
  const db = newDb(); ensureHandIndex(db);
  for (const players of ['not json', '["text", 5, null]', '{"id":1}', null]) add(db, players);
  assert.equal(searchHands(db, { limit: 50 }).hands.length, 4);
  assert.deepEqual(storedHand({ players: 'broken', actions: null }).actions, []);
});

test('repeated looks are recorded once per window and person', () => {
  const db = newDb(); let time = 0;
  const log = createReadLog(db, { now: () => time, windowMs: 100 });
  const look = (id) => log.viewed({ id, login: `a${id}` }, 'view_hand', 'H');
  look(1); look(1); look(2); time = 100; look(1);
  assert.deepEqual(db.prepare('SELECT actor FROM audit_log ORDER BY id').all().map((row) => row.actor), ['a1', 'a2', 'a1']);
});

test('a database is copied and checked on another thread while this one keeps running', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'op-copy-'));
  try {
    const db = newDb(join(dir, 'live.db'));
    db.exec('PRAGMA journal_mode = WAL');
    add(db, '[]');
    await copyDatabase(db, join(dir, 'copy.db'));
    const copy = new DatabaseSync(join(dir, 'copy.db'));
    assert.equal(copy.prepare('SELECT COUNT(*) n FROM hands').get().n, 1);
    copy.close();
    assert.equal(typeof await checkDatabase(join(dir, 'copy.db')), 'object');
    await assert.rejects(copyDatabase(db, join(dir, 'missing', 'copy.db')));
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
