// SPDX-License-Identifier: AGPL-3.0-only
// A conversation in Messages shows its newest messages, so a new reply is never cut off.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { DM_THREAD_LIMIT, readDirectThread } from './direct-messages.js';

const ME = 7;
const PEER = 1;

function makeDb(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, nick TEXT);
    CREATE TABLE direct_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
      body TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')), read_at TEXT);
    INSERT INTO users (id, nick) VALUES (7, 'Ana'), (1, 'Owner'), (9, 'Bo');
  `);
  return db;
}

const send = (db, from, to, body) => db.prepare('INSERT INTO direct_messages (from_id, to_id, body) VALUES (?, ?, ?)').run(from, to, body);

test('a long conversation returns its newest messages, oldest first', (t) => {
  const db = makeDb(t);
  const extra = 5;
  for (let i = 1; i <= DM_THREAD_LIMIT + extra; i += 1) send(db, i % 2 ? PEER : ME, i % 2 ? ME : PEER, `message ${i}`);
  send(db, 9, ME, 'from someone else');

  const messages = readDirectThread(db, ME, PEER);
  assert.equal(messages.length, DM_THREAD_LIMIT);
  assert.equal(messages.at(-1).body, `message ${DM_THREAD_LIMIT + extra}`, 'the newest message, such as a support reply, is shown');
  assert.equal(messages[0].body, `message ${extra + 1}`);
  assert.ok(messages.every((m, i) => i === 0 || m.id > messages[i - 1].id), 'read in order');
  assert.ok(messages.every((m) => m.body !== 'from someone else'), 'only this conversation');
  assert.equal(messages.at(-1).from_nick, 'Owner');
});

test('opening a conversation marks read only the messages it shows', (t) => {
  const db = makeDb(t);
  for (let i = 1; i <= DM_THREAD_LIMIT + 3; i += 1) send(db, PEER, ME, `message ${i}`);
  send(db, 9, ME, 'from someone else');

  const shown = readDirectThread(db, ME, PEER);
  const unread = db.prepare('SELECT body FROM direct_messages WHERE to_id = ? AND read_at IS NULL ORDER BY id').all(ME).map((m) => m.body);
  assert.deepEqual(unread, ['message 1', 'message 2', 'message 3', 'from someone else']);
  assert.ok(shown.every((m) => m.body !== 'message 1'));
});

test('an empty conversation is empty and marks nothing', (t) => {
  const db = makeDb(t);
  send(db, 9, ME, 'from someone else');
  assert.deepEqual(readDirectThread(db, ME, PEER), []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages WHERE read_at IS NOT NULL').get().n, 0);
});

test('the Messages route reads a conversation through readDirectThread', () => {
  const server = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /import \{ readDirectThread \} from '\.\/direct-messages\.js';/);
  assert.match(server, /messages: readDirectThread\(db, u\.id, peer\)/);
  assert.doesNotMatch(server, /ORDER BY m\.id ASC LIMIT 200/, 'the oldest-200 query is gone');
});
