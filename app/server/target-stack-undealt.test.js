import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { undealtEntrants } from './target-stack-undealt.js';

const EVENT = 'target-satellite';
const LATE = { id: 7, nick: 'Late entrant' };

function fixtureDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE hands(id INTEGER PRIMARY KEY AUTOINCREMENT, tournament_id TEXT, players TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE tourney_regs(tournament_id TEXT NOT NULL, user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY(tournament_id, user_id));`);
  return db;
}

const register = (db, userId, at = '2026-12-10 11:00:00', event = EVENT) =>
  db.prepare('INSERT INTO tourney_regs(tournament_id,user_id,created_at) VALUES(?,?,?)').run(event, userId, at);

const saveHand = (db, seats, at = '2026-12-10 11:00:05', event = EVENT) =>
  db.prepare('INSERT INTO hands(tournament_id,players,created_at) VALUES(?,?,?)')
    .run(event, typeof seats === 'string' ? seats : JSON.stringify(seats), at);

test('an entrant whom no saved hand dealt in is undealt', () => {
  const db = fixtureDb();
  register(db, LATE.id);
  saveHand(db, [{ id: 1, inHand: true }, { id: 2, inHand: true }]);

  assert.deepEqual(undealtEntrants(db, EVENT, [LATE]), [LATE]);
});

test('an entrant seated beside a hand but not dealt into it is undealt', () => {
  const db = fixtureDb();
  register(db, LATE.id);
  saveHand(db, [{ id: 1, inHand: true }, { id: 2, inHand: true }, { id: LATE.id, inHand: false }]);

  assert.deepEqual(undealtEntrants(db, EVENT, [LATE]), [LATE]);
});

test('an entrant dealt into a saved hand is not undealt', () => {
  const db = fixtureDb();
  register(db, LATE.id);
  saveHand(db, [{ id: 1, inHand: true }, { id: LATE.id, inHand: true }]);

  assert.deepEqual(undealtEntrants(db, EVENT, [LATE]), []);
});

test('hands of an earlier run under the same event id do not count as dealt', () => {
  const db = fixtureDb();
  saveHand(db, [{ id: 1, inHand: true }, { id: LATE.id, inHand: true }], '2026-12-09 11:00:05');
  register(db, LATE.id, '2026-12-10 11:00:00');
  saveHand(db, [{ id: 1, inHand: true }, { id: 2, inHand: true }], '2026-12-10 11:00:05');

  assert.deepEqual(undealtEntrants(db, EVENT, [LATE]), [LATE]);
});

test('an entrant with no saved hand since registering is not undealt: no hand shows them sitting one out', () => {
  const db = fixtureDb();
  saveHand(db, [{ id: 1, inHand: true }, { id: 2, inHand: true }], '2026-12-10 10:59:00');
  register(db, LATE.id, '2026-12-10 11:00:00');

  assert.deepEqual(undealtEntrants(db, EVENT, [LATE]), []);
});

test('hands of another event do not count as dealt', () => {
  const db = fixtureDb();
  register(db, LATE.id);
  saveHand(db, [{ id: 1, inHand: true }, { id: 2, inHand: true }]);
  saveHand(db, [{ id: LATE.id, inHand: true }], '2026-12-10 11:00:05', 'another-event');

  assert.deepEqual(undealtEntrants(db, EVENT, [LATE]), [LATE]);
});

test('a player without a registration has no entry to give back', () => {
  const db = fixtureDb();
  saveHand(db, [{ id: 1, inHand: true }, { id: 2, inHand: true }]);

  assert.deepEqual(undealtEntrants(db, EVENT, [LATE]), []);
});

test('a saved hand that cannot be read counts as dealt', () => {
  const db = fixtureDb();
  register(db, LATE.id);
  saveHand(db, '{not json');

  assert.deepEqual(undealtEntrants(db, EVENT, [LATE]), []);
});

test('only the undealt players of a mixed list are returned', () => {
  const db = fixtureDb();
  const played = { id: 3, nick: 'Played' };
  register(db, LATE.id);
  register(db, played.id);
  saveHand(db, [{ id: played.id, inHand: true }, { id: 4, inHand: true }]);

  assert.deepEqual(undealtEntrants(db, EVENT, [played, LATE]), [LATE]);
  assert.deepEqual(undealtEntrants(db, EVENT, []), []);
});
