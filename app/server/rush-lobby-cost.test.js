// SPDX-License-Identifier: AGPL-3.0-only
// Every open tab reads the lobby three times a minute, so its queries must not read whole tables.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rush-lobby-'));
process.env.GGPOKER_DATA = dir;
const { db } = await import('./db.js');
const { createRushLobby, RUSH_LOBBY_CACHE_MS } = await import('./rush-lobby.js');

let winner;
const addHand = (game, won, createdAt = "datetime('now')", table = 'rush-1') => db.prepare(`INSERT INTO hands (hand_no,table_id,game,players,result,created_at)
  VALUES (1,?,?,'[]',?,${createdAt})`).run(table, game, JSON.stringify({ winners: [{ id: winner, amount: won }] }));

before(() => {
  winner = Number(db.prepare("INSERT INTO users (login,nick,password) VALUES ('rush_winner','Rush Winner','x')").run().lastInsertRowid);
});
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

/** The statements the lobby runs, as SQLite plans them. */
function plansOf(work) {
  const seen = [];
  const recording = { prepare: (sql) => { seen.push(sql); return db.prepare(sql); } };
  work(createRushLobby(recording));
  return seen.filter((sql) => /FROM (hands|transactions)/.test(sql))
    .map((sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((row) => row.detail).join(' | '));
}

test('no lobby query reads every hand or every transaction', () => {
  const plans = plansOf((lobby) => { lobby.handsPerHourByTable(); lobby.leaderboard(); });
  assert.equal(plans.length, 3);
  for (const plan of plans) assert.doesNotMatch(plan, /SCAN (hands|transactions)/);
});

test('the figures count Rush hands and Cash Drops of the right period only', () => {
  addHand('rush', 500);
  addHand('rushplo', 300, "datetime('now')", 'rush-2');
  addHand('holdem', 9999);
  addHand('rush', 7000, "datetime('now','-2 days')");
  db.prepare("INSERT INTO transactions (user_id,kind,amount,balance_after) VALUES (?,'cashdrop',40,40)").run(winner);
  db.prepare("INSERT INTO transactions (user_id,kind,amount,balance_after) VALUES (?,'win',8888,8888)").run(winner);
  const lobby = createRushLobby(db);
  assert.deepEqual(Object.fromEntries(lobby.handsPerHourByTable()), { 'rush-1': 1, 'rush-2': 1 });
  assert.deepEqual(lobby.leaderboard().map((r) => [r.nick, r.won]), [['Rush Winner', 840]]);
});

test('visitors share one reading for a few seconds, then see new hands', () => {
  let now = 1_000_000;
  const lobby = createRushLobby(db, () => now);
  const first = lobby.leaderboard()[0].won, hands = lobby.handsPerHourByTable().get('rush-1');
  addHand('rush', 100);
  now += RUSH_LOBBY_CACHE_MS - 1;
  assert.equal(lobby.leaderboard()[0].won, first);
  assert.equal(lobby.handsPerHourByTable().get('rush-1'), hands);
  now += 1;
  assert.equal(lobby.leaderboard()[0].won, first + 100);
  assert.equal(lobby.handsPerHourByTable().get('rush-1'), hands + 1);
});
