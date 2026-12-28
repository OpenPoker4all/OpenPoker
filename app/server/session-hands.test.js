// SPDX-License-Identifier: AGPL-3.0-only
// The session window at the table: which hands count, and what each one cost and paid.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createSessionHands, SESSION_GAP_MS, SESSION_HAND_LIMIT, sessionHand } from './session-hands.js';
import { finishedHands, mergeHands, profitLine, roiLabel, sessionStats, signed } from '../src/lib/sessionStats.ts';
import { cardLookOf } from '../src/components/cardFronts.ts';
import { startServer } from './test-helpers.js';

const ME = 42;
const NOW = Date.parse('2026-12-28T12:00:00Z');
const MINUTE = 60_000;
const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const player = (id, patch = {}) => ({ id, nick: `P${id}`, stack: 1000, cards: ['As', 'Kd'], inHand: true, folded: false, totalBet: 100, seat: 0, ...patch });
const winner = (id, amount) => ({ id, nick: `P${id}`, amount });

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE hands (id INTEGER PRIMARY KEY, hand_no INTEGER, table_id TEXT, table_name TEXT, tournament_id TEXT, game TEXT, players TEXT, board TEXT, pot INTEGER, result TEXT, actions TEXT, meta TEXT, created_at TEXT)');
  const insert = db.prepare('INSERT INTO hands (hand_no,table_id,table_name,tournament_id,game,players,board,pot,result,actions,meta,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  let no = 0;
  const add = ({ table = 't1', tournament = null, game = 'holdem', players = [player(ME), player(7)], winners = [winner(ME, 200)], ago = 1, bb = 100 } = {}) =>
    Number(insert.run(++no, table, table, tournament, game, JSON.stringify(players), 'Ah Kh 2c', 200, JSON.stringify({ winners }), '[]', JSON.stringify({ blinds: { sb: 50, bb, ante: 0 } }), sqlTime(NOW - ago * MINUTE)).lastInsertRowid);
  const list = createSessionHands(db);
  return { db, add, list: (table = { tableId: 't1', game: 'holdem', bb: 100 }, options = {}) => list(table, ME, { now: NOW, ...options }) };
}

const outcome = (players, winners) => {
  const f = fixture();
  f.add({ players, winners });
  const [hand] = f.list();
  return [hand.outcome, hand.net];
};

test('equal amounts from different pots are two wins, and a shared pot is a tie', () => {
  const players = [player(ME, { totalBet: 100 }), player(7, { totalBet: 250 }), player(8, { totalBet: 250 })];
  const from = (id, amount, potIndex) => ({ ...winner(id, amount), potIndex });
  assert.deepEqual(outcome(players, [from(ME, 300, 0), from(7, 300, 1)]), ['won', 200]);
  assert.deepEqual(outcome(players, [from(ME, 150, 0), from(7, 150, 0), from(8, 300, 1)]), ['tie', 50]);
});

test('a win, a loss, a tie and a free fold are told apart', () => {
  assert.deepEqual(outcome([player(ME), player(7)], [winner(ME, 190)]), ['won', 90]);
  assert.deepEqual(outcome([player(ME), player(7)], [winner(7, 200)]), ['lost', -100]);
  assert.deepEqual(outcome([player(ME), player(7)], [winner(ME, 96), winner(7, 95)]), ['tie', -4], 'rake can make a split pot cost a little');
  assert.deepEqual(outcome([player(ME, { totalBet: 0, folded: true }), player(7)], [winner(7, 100)]), ['free', 0]);
});

test('winning less than was put in is a loss, not a win', () => {
  assert.deepEqual(outcome([player(ME, { totalBet: 500 }), player(7, { totalBet: 500 })], [winner(ME, 200), winner(7, 800)]), ['lost', -300]);
});

test('sitting out is not a hand played, and other players keep their cards private', () => {
  const f = fixture();
  f.add({ players: [player(ME, { inHand: false, cards: [] }), player(7), player(8)] });
  f.add({ players: [player(7), player(8)] });
  f.add({ players: [player(ME, { cards: ['2c', '3c'] }), player(7, { cards: ['Qs', 'Qh'] })] });
  const hands = f.list();
  assert.deepEqual(hands.map((h) => h.cards), [['2c', '3c']]);
  assert.doesNotMatch(JSON.stringify(hands), /Qs|Qh/);
  assert.equal(sessionHand(f.db.prepare('SELECT * FROM hands WHERE id = 2').get(), ME), null);
});

test('an hour without a hand starts a new cash session', () => {
  const f = fixture();
  const gap = SESSION_GAP_MS / MINUTE;
  f.add({ ago: gap + 60 });
  const older = f.add({ ago: gap - 5 });
  const newer = f.add({ ago: 10 });
  assert.deepEqual(f.list().map((h) => h.id), [newer, older]);
  assert.deepEqual(f.list(undefined, { now: NOW + 2 * SESSION_GAP_MS }), []);
});

test('a session stays at its table; a tournament follows the player to every table', () => {
  const f = fixture();
  f.add({ table: 'other' });
  const first = f.add({ table: 'mtt-1', tournament: 'mtt', ago: 300 });
  const second = f.add({ table: 'mtt-2', tournament: 'mtt', ago: 2 });
  assert.deepEqual(f.list(), []);
  assert.deepEqual(f.list({ tableId: 'mtt-2', tournamentId: 'mtt', game: 'holdem', bb: 100 }).map((h) => h.id), [second, first]);
});

test('fast fold follows the game and stake across tables', () => {
  const f = fixture();
  const a = f.add({ table: 'r1', game: 'rush' });
  const b = f.add({ table: 'r2', game: 'rush' });
  f.add({ table: 'r3', game: 'rush', bb: 500 });
  f.add({ table: 'r4', game: 'rushplo' });
  assert.deepEqual(f.list({ tableId: 'r2', game: 'rush', bb: 100 }).map((h) => h.id), [b, a]);
});

test('later requests bring only newer hands, and a long session is capped', () => {
  const f = fixture();
  const first = f.add();
  const second = f.add();
  assert.deepEqual(f.list(undefined, { after: first }).map((h) => h.id), [second]);
  for (let i = 0; i < SESSION_HAND_LIMIT; i++) f.add();
  assert.equal(f.list().length, SESSION_HAND_LIMIT);
});

const hand = (id, patch) => ({ id, handNo: id, tableId: 't1', at: 0, cards: ['As', 'Kd'], board: [], put: 100, won: 0, net: -100, outcome: 'lost', ...patch });

test('profit and ROI count every hand, losses included', () => {
  const stats = sessionStats([hand(4, { outcome: 'free', put: 0, net: 0 }), hand(3, { outcome: 'tie', net: 0 }), hand(2), hand(1, { outcome: 'won', net: 150 })]);
  assert.deepEqual(stats, { hands: 4, won: 1, lost: 1, tied: 1, free: 1, profit: 50, roi: (50 / 300) * 100 });
  assert.equal(roiLabel(stats.roi), '+16.7%');
  assert.equal(roiLabel(-100), '−100%');
  assert.equal(roiLabel(sessionStats([]).roi), '–');
  assert.equal(signed(0, String), '0');
});

test('the hand on the table is left out until it is over, and hands never repeat', () => {
  const hands = mergeHands([hand(2), hand(1)], [hand(3), hand(2)], SESSION_GAP_MS);
  assert.deepEqual(hands.map((h) => h.id), [3, 2, 1]);
  assert.deepEqual(finishedHands(hands, 't1', 3).map((h) => h.id), [2, 1]);
  assert.deepEqual(finishedHands(hands, 't2', 3).length, 3);
  assert.deepEqual(finishedHands(hands, 't1', null).length, 3);
});

test('an open window starts over after a break, except in a tournament', () => {
  const later = hand(3, { at: SESSION_GAP_MS + 1 });
  assert.deepEqual(mergeHands([hand(2), hand(1)], [later], SESSION_GAP_MS).map((h) => h.id), [3]);
  assert.deepEqual(mergeHands([hand(2), hand(1)], [later], null).map((h) => h.id), [3, 2, 1]);
  assert.deepEqual(mergeHands([hand(2)], [], SESSION_GAP_MS).map((h) => h.id), [2]);
});

test('a big-blind ante is part of what the hand cost', () => {
  const f = fixture();
  const id = f.add({ winners: [winner(ME, 190)] });
  f.db.prepare('UPDATE hands SET meta = ? WHERE id = ?').run(JSON.stringify({ deadAnte: { id: ME, amount: 25 } }), id);
  assert.deepEqual(f.list().map((h) => [h.put, h.net]), [[125, 65]]);
  f.db.prepare('UPDATE hands SET meta = ? WHERE id = ?').run(JSON.stringify({ deadAnte: { id: 7, amount: 25 } }), id);
  assert.equal(f.list()[0].put, 100);
});

test('the profit line starts at zero and needs two hands', () => {
  assert.equal(profitLine([hand(1)], 100, 42), null);
  assert.deepEqual(profitLine([hand(2, { net: 100 }), hand(1)], 100, 42), { points: '0,1 50,41 100,1', zeroY: 1 });
});

test('the peel shows the design and colours of the table cards', () => {
  const css = readFileSync(new URL('../src/card-art.css', import.meta.url), 'utf8');
  for (const id of ['official', 'official-four', 'official-gold', 'official-filled', 'official-two', 'official-classic-four', 'jumbo']) {
    for (const suit of 'cdhs') for (const mode of [false, true]) assert.ok(css.includes(cardLookOf(suit, id, mode).ink), `${id} ${suit}`);
  }
  assert.notEqual(cardLookOf('d', 'official', true).ink, cardLookOf('d', 'official', false).ink);
  assert.equal(cardLookOf('d', 'official-gold', true).ink, cardLookOf('d', 'official-gold', false).ink);
  assert.equal(cardLookOf('s', 'official-filled', false).mark, '#ffffff');
});

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

test('the session needs a sign-in and an open table', async () => {
  const token = await srv.login('DansiDanutz', 'ggpoker');
  assert.equal((await srv.get('/api/hands/session?table=none')).status, 401);
  assert.equal((await srv.get('/api/hands/session?table=none', { token })).status, 404);
  const tables = (await srv.get('/api/lobby', { token })).data.tables;
  const { status, data } = await srv.get(`/api/hands/session?table=${encodeURIComponent(tables[0].id)}&after=abc`, { token });
  assert.equal(status, 200);
  assert.deepEqual(data, { hands: [], gapMs: SESSION_GAP_MS });
});

test('the wide-table chat panel opens above its one-button dock instead of being squeezed into it', () => {
  const css = readFileSync(new URL('../src/table-desktop.css', import.meta.url), 'utf8');
  assert.match(css, /\.table-screen:has\(\.stage-wide\)\[class\] \.tchat-dock \.tchat-panel \{ position:absolute;[^}]*bottom:calc\(100% \+ 6px\)/);
});
