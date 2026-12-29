// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BOT_ROW_RETENTION_MS, createBotRowRetention } from './bot-row-retention.js';
import { createProductEvents } from './product-events.js';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const OLD = NOW - BOT_ROW_RETENTION_MS - 1000;
const PERSON = 1, BOT = 2;

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE play_rotation_bots(user_id INTEGER);
    INSERT INTO play_rotation_bots VALUES (${BOT});
    CREATE TABLE elo_history (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, created_at TEXT NOT NULL);`);
  const events = createProductEvents(db);
  const hand = (userId, ms) => {
    events.record('hand_completed', { userId, isBot: userId === BOT, now: new Date(ms) });
    db.prepare('INSERT INTO elo_history(user_id,created_at) VALUES (?,?)').run(userId, new Date(ms).toISOString().replace('T', ' ').slice(0, 19));
  };
  const left = () => ['product_events', 'elo_history'].map((t) => db.prepare(`SELECT user_id u FROM ${t} ORDER BY id`).all().map((r) => r.u));
  return { db, hand, left };
}

test('old bot rows go; a person\'s rows and recent bot rows stay', () => {
  const { db, hand, left } = database();
  hand(PERSON, OLD); hand(BOT, OLD); hand(BOT, OLD); hand(BOT, NOW); hand(PERSON, NOW);
  assert.equal(createBotRowRetention(db).prune(NOW), 4);
  assert.deepEqual(left(), [[PERSON, BOT, PERSON], [PERSON, BOT, PERSON]]);
});

test('the summary says from when its bot counts are complete', () => {
  const summary = createProductEvents(database().db).summary({ days: 30, now: new Date(NOW) });
  assert.equal(Date.parse(summary.since), NOW - 30 * 86_400_000);
  assert.equal(Date.parse(summary.botSince), NOW - BOT_ROW_RETENTION_MS);
});

test('a pass reads one batch, moves past people\'s rows, and later passes finish the work', () => {
  const { db, hand, left } = database();
  for (const user of [PERSON, PERSON, BOT, BOT, BOT]) hand(user, OLD);
  const retention = createBotRowRetention(db, { batchSize: 2 });
  assert.deepEqual([0, 1, 2, 3].map(() => retention.prune(NOW)), [0, 4, 2, 0]);
  hand(BOT, NOW);
  assert.equal(retention.prune(NOW), 0);
  assert.equal(retention.prune(NOW + BOT_ROW_RETENTION_MS + 1000), 2, 'the row goes once it is old enough');
  assert.deepEqual(left(), [[PERSON, PERSON], [PERSON, PERSON]]);
});
