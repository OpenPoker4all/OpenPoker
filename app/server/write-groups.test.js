// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { writeTogether, writeWithoutWaiting } from './write-groups.js';
import { createChatStore } from './chat.js';

const FULL = 2, NORMAL = 1;

function openDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'write-groups-'));
  const db = new DatabaseSync(path.join(dir, 'test.db'));
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE rows (n INTEGER NOT NULL)');
  return db;
}
const count = (db) => db.prepare('SELECT COUNT(*) n FROM rows').get().n;
const level = (db) => db.prepare('PRAGMA synchronous').get().synchronous;
const add = (db, n) => db.prepare('INSERT INTO rows VALUES (?)').run(n);

test('a group of writes is saved whole or not at all', (t) => {
  const db = openDb(t);
  assert.equal(writeTogether(db, () => { add(db, 1); add(db, 2); return 'done'; }), 'done');
  assert.equal(count(db), 2);
  assert.throws(() => writeTogether(db, () => { add(db, 3); add(db, null); }), /NOT NULL/);
  assert.equal(count(db), 2, 'the first row of the failed group is gone too');
  assert.equal(db.isTransaction, false);
});

test('a group inside another belongs to the outer one', (t) => {
  const db = openDb(t);
  assert.throws(() => writeTogether(db, () => {
    writeTogether(db, () => add(db, 1));
    assert.equal(db.isTransaction, true, 'the inner group does not commit');
    throw new Error('outer failed');
  }), /outer failed/);
  assert.equal(count(db), 0);
});

test('only the given write skips the wait for the disk', (t) => {
  const db = openDb(t);
  assert.equal(level(db), FULL);
  writeWithoutWaiting(db, () => { assert.equal(level(db), NORMAL); add(db, 1); });
  assert.equal(level(db), FULL);
  assert.throws(() => writeWithoutWaiting(db, () => add(db, null)), /NOT NULL/);
  assert.equal(level(db), FULL, 'also after a failure');
  writeTogether(db, () => { writeWithoutWaiting(db, () => add(db, 2)); });
  assert.equal(level(db), FULL);
  assert.equal(count(db), 2);
});

test('dealer lines do not wait for the disk; what a player writes does', (t) => {
  const db = openDb(t);
  db.exec(`CREATE TABLE chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, nick TEXT, table_id TEXT,
    channel TEXT, message TEXT, kind TEXT, created_at TEXT DEFAULT (datetime('now')))`);
  const levels = [];
  db.function('note_level', () => { levels.push(level(db)); return 0; });
  db.exec('CREATE TEMP TRIGGER seen AFTER INSERT ON main.chat_messages BEGIN SELECT note_level(); END');
  const store = createChatStore(db);
  store.append('t1', { userId: null, nick: 'Dealer', message: 'Ana folds', kind: 'dealer' });
  store.append('t1', { userId: 7, nick: 'Ana', message: 'nice hand' });
  assert.deepEqual(levels, [NORMAL, FULL]);
  assert.deepEqual(store.history('t1').map((l) => l.message), ['Ana folds', 'nice hand']);
});
