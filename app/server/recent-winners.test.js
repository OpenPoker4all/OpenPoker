// SPDX-License-Identifier: AGPL-3.0-only
// The lobby's "Recent winners" are recorded public tournament wins, never generated ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer, writeFixture } from './test-helpers.js';

const addPlayer = (db, nick, extra = {}) => {
  const id = Number(db.prepare('INSERT INTO users (login,nick,password) VALUES (?,?,?)').run(`w_${nick}`, nick, 'x').lastInsertRowid);
  if (extra.banned) db.prepare('UPDATE users SET banned=1 WHERE id=?').run(id);
  if (extra.deleted) db.prepare("UPDATE users SET deleted_at=datetime('now') WHERE id=?").run(id);
  return id;
};
const addEvent = (db, id, extra = {}) => {
  db.prepare("INSERT INTO tournaments (id,name,buyin,start_at,status,private,chip_economy) VALUES (?,?,100,datetime('now'),'completed',?,?)")
    .run(id, `Event ${id}`, extra.private ? 1 : 0, extra.chips ? 1 : 0);
};
const addAward = (db, userId, event, amount, { kind = 'tourney_win', currency = 'USD', age = '-1 minutes' } = {}) =>
  db.prepare("INSERT INTO transactions (user_id,kind,currency,amount,balance_after,memo,tournament_id,created_at) VALUES (?,?,?,?,0,'',?,datetime('now',?))")
    .run(userId, kind, currency, amount, event, age);

async function lobbyWinners(srv) {
  const { status, data } = await srv.get('/api/lobby');
  assert.equal(status, 200);
  return data.recentWinners;
}

test('a room where nobody has won anything lists no recent winners', async () => {
  const srv = await startServer();
  try {
    assert.deepEqual(await lobbyWinners(srv), []);
  } finally { await srv.stop(); }
});

test('recent winners are the newest recorded tournament wins, in cents, with bots marked', async () => {
  const srv = await startServer();
  try {
    writeFixture(srv.dataDir, (db) => {
      addEvent(db, 'open-1');
      const ana = addPlayer(db, 'Ana'), bo = addPlayer(db, 'Bo'), robot = addPlayer(db, 'Robo');
      db.prepare('INSERT INTO play_rotation_bots VALUES (?,?)').run(9999, robot);
      addAward(db, ana, 'open-1', 12500);
      addAward(db, robot, 'open-1', 300, { currency: 'PLAY' }); // whole chips
      addAward(db, bo, 'open-1', 700);
      addAward(db, ana, 'open-1', 4000, { kind: 'tourney_payout' }); // a cash, not a win
    });
    assert.deepEqual(await lobbyWinners(srv), [
      { nick: 'Bo', amount: 700, isBot: false },
      { nick: 'Robo', amount: 30000, isBot: true },
      { nick: 'Ana', amount: 12500, isBot: false },
    ]);
  } finally { await srv.stop(); }
});

test('recent winners leave out private events, club chips, closed accounts, empty prizes and old wins', async () => {
  const srv = await startServer();
  try {
    writeFixture(srv.dataDir, (db) => {
      addEvent(db, 'open-1'); addEvent(db, 'home-1', { private: true }); addEvent(db, 'club-1', { chips: true });
      const ana = addPlayer(db, 'Ana');
      addAward(db, ana, 'home-1', 100);
      addAward(db, ana, 'club-1', 200);
      addAward(db, ana, 'gone-event', 300);
      addAward(db, ana, 'open-1', 0);
      addAward(db, ana, 'open-1', 400, { age: '-31 days' });
      addAward(db, addPlayer(db, 'Banned', { banned: true }), 'open-1', 500);
      addAward(db, addPlayer(db, 'Deleted', { deleted: true }), 'open-1', 600);
    });
    assert.deepEqual(await lobbyWinners(srv), []);
  } finally { await srv.stop(); }
});

test('at most five recent winners are sent', async () => {
  const srv = await startServer();
  try {
    writeFixture(srv.dataDir, (db) => {
      addEvent(db, 'open-1');
      const ana = addPlayer(db, 'Ana');
      for (let i = 1; i <= 7; i++) addAward(db, ana, 'open-1', i * 100);
    });
    assert.deepEqual((await lobbyWinners(srv)).map((w) => w.amount), [700, 600, 500, 400, 300]);
  } finally { await srv.stop(); }
});

test('the lobby shows the BOT tag on a bot winner and no heading without winners', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../src/pages/Lobby.tsx'), 'utf8');
  const start = src.indexOf('(data?.recentWinners || []).length');
  assert.ok(start >= 0, 'the heading depends on there being winners');
  const block = src.slice(start, start + 800);
  assert.match(block, /recentWinners \|\| \[\]\)\.length > 0 && <div className="mini-stats-label">Recent winners/);
  assert.match(block, /w\.isBot && <span className="bot-badge"/);
});
