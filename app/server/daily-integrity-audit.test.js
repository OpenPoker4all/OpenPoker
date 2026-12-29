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

function makePrizeAuditDb(nowMs) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tables(id TEXT PRIMARY KEY, game TEXT, enabled INTEGER DEFAULT 1, private INTEGER DEFAULT 0, chip_economy INTEGER DEFAULT 0);
    CREATE TABLE hands(id INTEGER PRIMARY KEY AUTOINCREMENT, hand_no INTEGER NOT NULL DEFAULT 1, table_id TEXT, pot INTEGER, result TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE users(id INTEGER PRIMARY KEY, balance INTEGER DEFAULT 0);
    CREATE TABLE tournaments(
      id TEXT PRIMARY KEY, name TEXT, status TEXT, enabled INTEGER DEFAULT 1, start_at TEXT, entrants INTEGER DEFAULT 0,
      buyin INTEGER DEFAULT 0, fee INTEGER DEFAULT 0, bounty INTEGER DEFAULT 0, gtd INTEGER DEFAULT 0,
      mode TEXT DEFAULT 'STANDARD', ruleset TEXT DEFAULT '', payout_curve TEXT DEFAULT '', bounty_variant TEXT DEFAULT '',
      play_money INTEGER DEFAULT 1, chip_economy INTEGER DEFAULT 0, late_reg INTEGER DEFAULT 0, max_players INTEGER DEFAULT 60,
      target_buyin INTEGER DEFAULT 0, target_tournament_id TEXT, time_limit_min INTEGER DEFAULT 0,
      addon_fee INTEGER DEFAULT 0, phase_type TEXT DEFAULT ''
    );
    CREATE TABLE transactions(
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, kind TEXT, currency TEXT, amount INTEGER,
      tournament_id TEXT, reference TEXT
    );
    CREATE TABLE play_rotation_slots(id TEXT PRIMARY KEY, start_at TEXT NOT NULL, format TEXT NOT NULL);
    CREATE TABLE satellite_target_receipts(
      source_tournament_id TEXT NOT NULL, user_id INTEGER NOT NULL, ticket_reference TEXT NOT NULL,
      target_tournament_id TEXT NOT NULL, status TEXT NOT NULL,
      PRIMARY KEY (source_tournament_id, user_id, ticket_reference)
    );
  `);
  for (const game of REQUIRED_PLAY_GAMES) {
    db.prepare('INSERT INTO tables(id, game) VALUES (?, ?)').run(`${game}-1`, game);
  }
  const slotMs = Math.floor(nowMs / (30 * 60_000)) * (30 * 60_000);
  const t0 = new Date(slotMs - 60 * 60_000).toISOString();
  const t1 = new Date(slotMs - 30 * 60_000).toISOString();
  const t2 = new Date(slotMs + 30 * 60_000).toISOString();
  const t3 = new Date(slotMs + 60 * 60_000).toISOString();

  // 1) Completed PKO tournament with exact prize & bounty distribution + 1 bot grant
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,entrants,buyin,fee,bounty,mode,payout_curve,bounty_variant,play_money,late_reg,max_players)
    VALUES('play-rotation-100','Bounty Hunters PKO','completed',?,12,100,0,50,'BOUNTY','gg','pko',1,15,60)`).run(t0);
  db.prepare('INSERT INTO play_rotation_slots VALUES(?,?,?)').run('play-rotation-100', t0, 'pko_nlh');
  for (let u = 1; u <= 12; u += 1) {
    db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,tournament_id) VALUES(?,'tourney_buyin','PLAY',-100,'play-rotation-100')").run(u);
  }
  db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,tournament_id) VALUES(1,'tourney_win','PLAY',300,'play-rotation-100'),(2,'tourney_payout','PLAY',180,'play-rotation-100'),(3,'tourney_payout','PLAY',120,'play-rotation-100')").run();
  db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,tournament_id) VALUES(1,'bounty','PLAY',400,'play-rotation-100'),(1,'pko_winner_bounty','PLAY',200,'play-rotation-100')").run();

  // 2) Completed Multi-Seat Satellite bound to upcoming target (2 seats + 200 cash remainder)
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,entrants,buyin,fee,mode,payout_curve,play_money,late_reg,max_players,target_buyin,target_tournament_id)
    VALUES('play-rotation-101','Masters Satellite','completed',?,12,100,0,'SATELLITE','gg',1,15,60,500,'play-rotation-103')`).run(t1);
  db.prepare('INSERT INTO play_rotation_slots VALUES(?,?,?)').run('play-rotation-101', t1, 'sat_masters');
  for (let u = 1; u <= 12; u += 1) {
    db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,tournament_id) VALUES(?,'tourney_buyin','PLAY',-100,'play-rotation-101')").run(u);
  }
  db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,tournament_id) VALUES(1,'satellite_win','TICKET',1,'play-rotation-101'),(2,'satellite_win','TICKET',1,'play-rotation-101'),(3,'tourney_payout','PLAY',200,'play-rotation-101')").run();
  db.prepare("INSERT INTO satellite_target_receipts VALUES('play-rotation-101',1,'ref1','play-rotation-103','registered'),('play-rotation-101',2,'ref2','play-rotation-103','registered')").run();

  // 3) Future slots (unbound target test target + open late reg)
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,buyin,mode,payout_curve,play_money,late_reg,max_players,target_tournament_id)
    VALUES('play-rotation-102','Deepstack Sat','registering',?,100,'SATELLITE','',1,15,60,'play-rotation-103')`).run(t2);
  db.prepare('INSERT INTO play_rotation_slots VALUES(?,?,?)').run('play-rotation-102', t2, 'sat_deepstack');
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,buyin,mode,payout_curve,play_money,late_reg,max_players)
    VALUES('play-rotation-103','Masters Freezeout','registering',?,500,'STANDARD','gg',1,15,60)`).run(t3);
  db.prepare('INSERT INTO play_rotation_slots VALUES(?,?,?)').run('play-rotation-103', t3, 'masters_freezeout');

  // 4) Zero-buyin legacy showcase running row should NOT fail as stuck_running_tournament
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,buyin,play_money)
    VALUES('showcase-nlh-1','Demo','running',?,0,1)`).run(new Date(nowMs - 48 * 3600_000).toISOString());

  return { db, slotMs };
}

test('daily integrity audit verifies PKO + Satellite prize/bounty/ticket conservation and rotation rules', () => {
  const nowMs = Date.UTC(2026, 11, 10, 12, 5, 0);
  const { db } = makePrizeAuditDb(nowMs);
  const report = runDailyIntegrityAudit(db, { nowMs });
  assert.equal(report.ok, true, JSON.stringify(report.anomalies));
  assert.equal(report.tournamentPrizes.checked, 2);
  assert.equal(report.tournamentPrizes.totalBuyins, 2400);
  assert.equal(report.tournamentPrizes.totalPrizes, 800);
  assert.equal(report.tournamentPrizes.totalBounties, 600);
  assert.equal(report.tournamentPrizes.totalTickets, 2);
  assert.equal(report.tournamentPrizes.mismatches, 0);
  assert.equal(report.tournaments.stuckRunning, 0);
  assert.equal(report.rotation.started24h, 2);
  assert.equal(report.rotation.completed24h, 2);
  assert.equal(report.rotation.adjacentDuplicates, 0);
  assert.equal(report.rotation.unboundSatellites, 0);
  db.close();
});

test('daily integrity audit flags prize/bounty leaks, undelivered satellite seats, closed late reg, and adjacent duplicates', () => {
  const nowMs = Date.UTC(2026, 11, 10, 12, 5, 0);
  const { db, slotMs } = makePrizeAuditDb(nowMs);
  // Leak 50 PLAY in PKO bounties and fail to deliver one satellite seat receipt
  db.prepare("UPDATE transactions SET amount=350 WHERE tournament_id='play-rotation-100' AND kind='bounty'").run();
  db.prepare("DELETE FROM satellite_target_receipts WHERE source_tournament_id='play-rotation-101' AND user_id=2").run();
  // Close late reg on upcoming slot and clear satellite target
  db.prepare("UPDATE tournaments SET late_reg=0 WHERE id='play-rotation-103'").run();
  db.prepare("UPDATE tournaments SET target_tournament_id=NULL WHERE id='play-rotation-102'").run();
  // Adjacent duplicate format and zombie cover storm
  const t4 = new Date(slotMs + 90 * 60_000).toISOString();
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,buyin,mode,payout_curve,play_money,late_reg,max_players)
    VALUES('play-rotation-104','Masters Freezeout Duplicate','registering',?,500,'STANDARD','gg',1,15,60)`).run(t4);
  db.prepare('INSERT INTO play_rotation_slots VALUES(?,?,?)').run('play-rotation-104', t4, 'masters_freezeout');
  for (let i = 1; i <= 3; i += 1) {
    const start = new Date(slotMs - i * 60_000).toISOString();
    db.prepare("INSERT INTO tournaments(id,name,status,start_at,buyin,play_money) VALUES(?,'Flip Cover','running',?,100,1)").run(`play-rotation-cover-${i}`, start);
  }
  const report = runDailyIntegrityAudit(db, { nowMs, expectedRotationFormats: ['pko_nlh', 'masters_freezeout'] });
  assert.equal(report.ok, false);
  const codes = new Set(report.anomalies.map((a) => a.code));
  assert.ok(codes.has('tournament_bounty_mismatch'));
  assert.ok(codes.has('satellite_seat_undelivered'));
  assert.ok(codes.has('rotation_late_reg_closed'));
  assert.ok(codes.has('rotation_satellite_unbound'));
  assert.ok(codes.has('rotation_adjacent_duplicate'));
  assert.ok(codes.has('zombie_rotation_covers'));
  assert.ok(codes.has('missing_rotation_format'));
  db.close();
});

test('daily integrity audit accepts a spare seat turned into a value ticket and flags one left unusable', () => {
  const nowMs = Date.UTC(2026, 11, 10, 12, 5, 0);
  const { db } = makePrizeAuditDb(nowMs);
  const setSpare = (status) => db.prepare("UPDATE satellite_target_receipts SET status=? WHERE source_tournament_id='play-rotation-101' AND user_id=2").run(status);
  const flagged = () => runDailyIntegrityAudit(db, { nowMs }).anomalies.some((a) => a.code === 'satellite_seat_undelivered');
  setSpare('converted');
  assert.equal(flagged(), false);
  setSpare('already_registered');
  assert.equal(flagged(), true);
});

test('daily integrity audit scopes recurring house tournaments and satellites to their current run only', () => {
  const nowMs = Date.UTC(2026, 11, 10, 12, 5, 0);
  const { db } = makePrizeAuditDb(nowMs);
  db.prepare("DELETE FROM play_rotation_slots").run();
  db.prepare("DELETE FROM tournaments WHERE id LIKE 'play-rotation-%'").run();
  db.prepare("DELETE FROM transactions").run();
  db.prepare("DELETE FROM satellite_target_receipts").run();

  const run1Start = new Date(nowMs - 25 * 3600_000).toISOString();
  const run2Start = new Date(nowMs - 30 * 60_000).toISOString();
  const futureStart = new Date(nowMs + 2 * 3600_000).toISOString();

  // Recurring Daily Guarantees GG tournament with 25,000 GTD: settled cleanly twice (once yesterday, once today)
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,entrants,buyin,fee,gtd,mode,payout_curve,play_money,late_reg,max_players)
    VALUES('gg-daily-guarantees-nlh','Daily Guarantees','completed',?,2,1000,0,25000,'STANDARD','gg',1,60,144)`).run(run2Start);
  for (const [suffix, ts] of [['r1', run1Start], ['r2', run2Start]]) {
    db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,tournament_id,reference) VALUES
      (1,'tourney_buyin','PLAY',-1000,'gg-daily-guarantees-nlh',?),
      (2,'tourney_buyin','PLAY',-1000,'gg-daily-guarantees-nlh',?),
      (1,'tourney_payout','PLAY',8750,'gg-daily-guarantees-nlh',?),
      (2,'tourney_win','PLAY',16250,'gg-daily-guarantees-nlh',?)`)
      .run(`${suffix}-b1`, `${suffix}-b2`, `${suffix}-p2`, `${suffix}-w1`);
    void ts;
  }

  // Recurring GG Multi-Seat Satellite: settled cleanly across two runs, checking only Run 2 receipts
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,entrants,buyin,fee,gtd,mode,payout_curve,play_money,late_reg,max_players,target_buyin,target_tournament_id)
    VALUES('gg-multi-seat-sat','Masters Sat','completed',?,4,250,0,1000,'SATELLITE','gg',1,30,144,500,'gg-masters-freezeout')`).run(run2Start);
  db.prepare(`INSERT INTO tournaments(id,name,status,start_at,entrants,buyin,mode,payout_curve,play_money,late_reg,max_players)
    VALUES('gg-masters-freezeout','Masters','registering',?,0,500,'STANDARD','gg',1,60,144)`).run(futureStart);
  for (const runTag of ['run1', 'run2']) {
    for (let u = 1; u <= 4; u += 1) {
      db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,tournament_id,reference) VALUES(?,'tourney_buyin','PLAY',-250,'gg-multi-seat-sat',?)")
        .run(u, `${runTag}-b-${u}`);
    }
    for (const u of [1, 2]) {
      const ref = `satellite:ticket:gg-multi-seat-sat:${runTag}:${u}`;
      db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,tournament_id,reference) VALUES(?,'satellite_win','TICKET',1,'gg-multi-seat-sat',?)").run(u, ref);
      db.prepare("INSERT INTO satellite_target_receipts VALUES('gg-multi-seat-sat',?,?, 'gg-masters-freezeout','registered')").run(u, ref);
    }
  }

  const healthy = runDailyIntegrityAudit(db, { nowMs });
  assert.equal(healthy.ok, true, JSON.stringify(healthy.anomalies));
  assert.equal(healthy.tournamentPrizes.checked, 2);
  assert.equal(healthy.tournamentPrizes.totalBuyins, 3000);
  assert.equal(healthy.tournamentPrizes.totalPrizes, 25000);
  assert.equal(healthy.tournamentPrizes.totalTickets, 2);

  // Removing one Run 2 receipt MUST fail even though Run 1 receipts still exist in the table.
  db.prepare("DELETE FROM satellite_target_receipts WHERE ticket_reference='satellite:ticket:gg-multi-seat-sat:run2:2'").run();
  const broken = runDailyIntegrityAudit(db, { nowMs });
  assert.equal(broken.ok, false);
  assert.ok(broken.anomalies.some((a) => a.code === 'satellite_seat_undelivered'));
  db.close();
});
