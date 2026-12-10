// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { REQUIRED_PLAY_GAMES, defaultAuditDbPath, runDailyIntegrityAudit } from '../tools/daily-integrity-audit.mjs';

function makeHealthyDb(nowMs) {
  const db = new DatabaseSync(':memory:');
  // Matches the real app/server/db.js schema (hands stores rake/winners inside result JSON;
  // created_at uses SQLite datetime('now') space-separated format; tournaments has start_at, no finished_at).
  db.exec(`
    CREATE TABLE tables(id TEXT PRIMARY KEY, game TEXT, enabled INTEGER DEFAULT 1, private INTEGER DEFAULT 0, chip_economy INTEGER DEFAULT 0);
    CREATE TABLE hands(id INTEGER PRIMARY KEY AUTOINCREMENT, hand_no INTEGER NOT NULL DEFAULT 1, table_id TEXT, pot INTEGER, result TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE tournaments(id TEXT PRIMARY KEY, name TEXT, status TEXT, enabled INTEGER DEFAULT 1, start_at TEXT, entrants INTEGER DEFAULT 0);
    CREATE TABLE users(id INTEGER PRIMARY KEY, balance INTEGER);
    CREATE TABLE organizer_chip_accounts(organizer_id INTEGER, account_key TEXT, balance INTEGER);
  `);
  for (const game of REQUIRED_PLAY_GAMES) {
    db.prepare('INSERT INTO tables(id, game) VALUES (?, ?)').run(`${game}-1`, game);
  }
  // Space-separated SQLite datetime on the cutoff date (tests julianday normalization)
  const sqliteRecent = '2026-12-09 23:00:00';
  const isoRecent = new Date(nowMs - 10 * 60_000).toISOString();
  db.prepare('INSERT INTO hands(table_id, pot, result, created_at) VALUES (?,?,?,?)')
    .run('holdem-1', 1000, JSON.stringify({ pot: 1000, rake: 50, winners: [{ userId: 1, amount: 950 }] }), sqliteRecent);
  db.prepare('INSERT INTO hands(table_id, pot, result, created_at) VALUES (?,?,?,?)')
    .run('omaha-1', 2000, JSON.stringify({ pot: 2000, rake: 100, winners: [{ userId: 2, amount: 1900 }] }), isoRecent);
  db.prepare('INSERT INTO tournaments(id, name, status, start_at, entrants) VALUES (?,?,?,?,?)')
    .run('play-rotation-1', '30m Holdem', 'completed', new Date(nowMs - 60 * 60_000).toISOString(), 18);
  db.prepare('INSERT INTO tournaments(id, name, status, start_at, entrants) VALUES (?,?,?,?,?)')
    .run('play-rotation-2', '30m Holdem Live', 'running', isoRecent, 18);
  db.prepare('INSERT INTO tournaments(id, name, status, start_at, entrants) VALUES (?,?,?,?,?)')
    .run('play-rotation-3', '30m Holdem Next', 'registering', new Date(nowMs + 15 * 60_000).toISOString(), 4);
  db.prepare('INSERT INTO users VALUES (1, 50000), (2, 120000)').run();
  db.prepare("INSERT INTO organizer_chip_accounts VALUES (1, 'wallet:1', 100000)").run();
  return db;
}

test('defaultAuditDbPath targets ggpoker.db under server data dir', () => {
  const prevDb = process.env.GGPOKER_DB;
  const prevData = process.env.GGPOKER_DATA;
  try {
    delete process.env.GGPOKER_DB;
    process.env.GGPOKER_DATA = '/data';
    assert.equal(defaultAuditDbPath(), '/data/ggpoker.db');
  } finally {
    if (prevDb === undefined) delete process.env.GGPOKER_DB; else process.env.GGPOKER_DB = prevDb;
    if (prevData === undefined) delete process.env.GGPOKER_DATA; else process.env.GGPOKER_DATA = prevData;
  }
});

test('daily integrity audit passes on real hands/tournaments schema including SQLite space-separated timestamps', () => {
  const nowMs = Date.UTC(2026, 11, 10, 4, 0, 0);
  const db = makeHealthyDb(nowMs);
  const report = runDailyIntegrityAudit(db, { nowMs });
  assert.equal(report.ok, true);
  assert.equal(report.hands.checked, 2);
  assert.equal(report.hands.totalPot, 3000);
  assert.equal(report.hands.totalRakeBurned, 150);
  assert.equal(report.tournaments.completed24h, 1);
  assert.equal(report.tournaments.running, 1);
  assert.equal(report.tournaments.registering, 1);
  assert.equal(report.anomalies.length, 0);
  db.close();
});

test('daily integrity audit catches overpaid pots, overdue tournaments, missing games, and negative wallets', () => {
  const nowMs = Date.UTC(2026, 11, 10, 4, 0, 0);
  const db = makeHealthyDb(nowMs);
  const sqliteRecent = '2026-12-10 03:55:00';
  db.prepare("DELETE FROM tables WHERE game='omaha'").run();
  db.prepare('INSERT INTO hands(table_id, pot, result, created_at) VALUES (?,?,?,?)')
    .run('holdem-1', 1000, JSON.stringify({ pot: 1000, rake: 50, winners: [{ userId: 1, amount: 1000 }] }), sqliteRecent);
  db.prepare('INSERT INTO tournaments(id, name, status, start_at, entrants) VALUES (?,?,?,?,?)')
    .run('overdue-1', 'Stuck Reg', 'registering', new Date(nowMs - 45 * 60_000).toISOString(), 6);
  db.prepare('INSERT INTO users VALUES (9, -100)').run();

  const report = runDailyIntegrityAudit(db, { nowMs });
  assert.equal(report.ok, false);
  const codes = new Set(report.anomalies.map((a) => a.code));
  assert.ok(codes.has('missing_play_game_tables'));
  assert.ok(codes.has('hand_overpaid'));
  assert.ok(codes.has('overdue_registering_tournament'));
  assert.ok(codes.has('negative_play_balance'));
  db.close();
});
