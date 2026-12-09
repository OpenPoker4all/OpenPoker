import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bubbleRefund, changeEntry, installPlayBounty, protectedPlaces } from './short-deck-bounty.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tournaments (
      id TEXT PRIMARY KEY, name TEXT, game TEXT, format TEXT, mode TEXT, ruleset TEXT,
      buyin INTEGER, fee INTEGER, bounty INTEGER, gtd INTEGER, start_at TEXT,
      late_reg INTEGER, max_players INTEGER, enabled INTEGER DEFAULT 1,
      status TEXT, entrants INTEGER DEFAULT 0, chip_economy INTEGER DEFAULT 0
    );
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, play_chips INTEGER NOT NULL DEFAULT 0, balance INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE tourney_regs (tournament_id TEXT, user_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (tournament_id,user_id));
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, kind TEXT, currency TEXT,
      amount INTEGER, balance_after INTEGER, memo TEXT, reference TEXT, tournament_id TEXT
    );
  `);
  installPlayBounty(db);
  const start = new Date(Date.now() + 60_000).toISOString();
  db.prepare(`UPDATE tournaments SET start_at=?, status='registering', entrants=10 WHERE id=?`)
    .run(start, 'play-short-deck-bounty');
  db.prepare('INSERT INTO users(id,balance) VALUES (?,?*100)').run(7, 5000);
  return { db, tournament: db.prepare('SELECT * FROM tournaments WHERE id=?').get('play-short-deck-bounty') };
}

test('a Play Money re-entry is charged and the second elimination qualifies for bubble credit', () => {
  const { db, tournament } = fixture();
  try {
    const cost = tournament.buyin + tournament.fee;
    changeEntry(db, tournament, 7);
    const first = db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=7').get().play_chips;
    assert.equal(first, 5000 - cost);

    // A running event permits the paid re-entry and increments the same
    // immutable entry record rather than creating a duplicate registration.
    db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(tournament.id);
    // This is the room's consumed-entry boundary after the first elimination:
    // the player may register again while their historical entry count remains.
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(tournament.id, 7);
    changeEntry(db, { ...tournament, status: 'running' }, 7);
    const entry = db.prepare('SELECT entries,early FROM play_pko_entries WHERE tournament_id=? AND user_id=?').get(tournament.id, 7);
    assert.deepEqual({ entries: entry.entries, early: entry.early }, { entries: 2, early: 1 });
    assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=7').get().play_chips, 5000 - cost * 2);

    // Ten entrants create one protected place. The second entry's early flag
    // is carried into the finish calculation, so place 2 (one paid place)
    // receives exactly one buy-in+fee refund once registration has closed.
    assert.equal(protectedPlaces(10), 1);
    const closedAt = Date.parse(tournament.start_at) + tournament.late_reg * 60_000 + 1;
    const refund = bubbleRefund(tournament, entry, 2, 1, closedAt);
    assert.equal(refund, cost);
    const noCredit = bubbleRefund(tournament, entry, 3, 1, closedAt);
    assert.equal(noCredit, 0);
  } finally {
    db.close();
  }
});

test('late entrants, paid places and fields under ten never get a bubble refund', () => {
  const t={entrants:10,buyin:994,fee:86,registration_closed_at:100};
  for (const [record,place,time] of [[{early:0},4,101],[{early:1},3,101],[{early:1},4,99]]) {
    assert.equal(bubbleRefund(t,record,place,3,time),0);
  }
  assert.equal(bubbleRefund({...t,entrants:9},{early:1},4,3,101),0);
  assert.equal(protectedPlaces(99),1);
  assert.equal(protectedPlaces(100),2);
  assert.equal(protectedPlaces(10000),10);
});
