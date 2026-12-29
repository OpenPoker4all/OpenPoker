// SPDX-License-Identifier: AGPL-3.0-only
// Who came, who played, who came back; and the newest movements of each wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAnalyticsRoute, readAnalytics } from './analytics-read.js';
import { ensureWalletIndex, newestOfEachWallet } from './wallet-history.js';

const NOW = Date.parse('2026-12-28T12:00:00.000Z'); // A Monday.
const at = (daysAgo) => new Date(NOW - daysAgo * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT, password TEXT, is_admin INTEGER DEFAULT 0, staff_role TEXT, deleted_at TEXT, created_at TEXT);
    CREATE TABLE play_rotation_bots (position INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE);
    CREATE TABLE hands (id INTEGER PRIMARY KEY, created_at TEXT);
    CREATE TABLE hand_players (user_id INTEGER, hand_row INTEGER, PRIMARY KEY (user_id, hand_row)) WITHOUT ROWID;
    CREATE TABLE hand_players_progress (id INTEGER PRIMARY KEY, next_row INTEGER); INSERT INTO hand_players_progress VALUES (1, 0);
    CREATE TABLE product_events (id INTEGER PRIMARY KEY, name TEXT, is_bot INTEGER, created_at TEXT);
    CREATE TABLE marketplace_orders (id TEXT, buyer_user_id INTEGER, status TEXT, created_at TEXT);
    CREATE TABLE marketplace_payments (order_id TEXT, recorded_at TEXT);
    CREATE TABLE organizer_billing_ledger (id INTEGER PRIMARY KEY, user_id INTEGER, kind TEXT, amount_cents INTEGER, metadata TEXT, created_at TEXT);`);
  let row = 0;
  return {
    db,
    user: (id, daysAgo, extra = {}) => db.prepare('INSERT INTO users (id, login, password, staff_role, created_at) VALUES (?,?,?,?,?)').run(id, extra.login ?? `p${id}`, extra.password ?? 'a:b', extra.role ?? null, at(daysAgo)),
    hand: (daysAgo, ...ids) => { row += 1; db.prepare('INSERT INTO hands VALUES (?,?)').run(row, at(daysAgo)); for (const id of ids) db.prepare('INSERT INTO hand_players VALUES (?,?)').run(id, row); },
  };
}

test('days count people only, beside the days before', (t) => {
  const { db, user, hand } = setup(t);
  user(1, 3); user(2, 40); user(3, 9); user(4, 1, { login: 'guest_01234567-abc' }); user(5, 1, { role: 'support' }); user(6, 1, { password: 'bot' });
  hand(0, 1, 2); hand(0, 1); hand(2, 1, 4, 5, 6); hand(8, 2, 3);
  db.exec(`INSERT INTO product_events (name, is_bot, created_at) VALUES ('guest_joined', 0, '${new Date(NOW).toISOString()}'), ('guest_joined', 1, '${new Date(NOW).toISOString()}')`);
  const report = readAnalytics(db, { days: 7, now: NOW });
  assert.equal(report.series.length, 7);
  assert.deepEqual(report.series.at(-1), { day: '2026-12-28', joined: 0, players: 2, hands: 3 });
  assert.deepEqual(report.series.at(-3), { day: '2026-12-26', joined: 0, players: 1, hands: 1 });
  assert.deepEqual(report.now, { joined: 1, players: 2, hands: 4 });
  assert.deepEqual(report.before, { joined: 1, players: 2, hands: 2 });
  assert.equal(report.guests, 1);
});

test('a bot of the scheduled tournaments is not a player, whatever its password looks like', (t) => {
  const { db, user, hand } = setup(t);
  user(1, 3); user(7, 3);
  db.exec('INSERT INTO play_rotation_bots VALUES (0, 7)');
  hand(0, 1, 7); hand(0, 7); hand(8, 7);
  const report = readAnalytics(db, { days: 7, now: NOW });
  assert.deepEqual(report.now, { joined: 1, players: 1, hands: 1 });
  assert.deepEqual(report.before, { joined: 0, players: 0, hands: 0 });
  assert.equal(report.cohorts.reduce((sum, { joined }) => sum + joined, 0), 1);
});

test('orders, purchases and renewals are counted where they are recorded, without staff', (t) => {
  const { db, user } = setup(t);
  user(1, 3); user(5, 3, { role: 'support' });
  const today = new Date(NOW).toISOString(), old = new Date(NOW - 20 * 86_400_000).toISOString();
  db.exec(`INSERT INTO marketplace_orders VALUES ('a', 1, 'paid', '${today}'), ('b', 1, 'awaiting_payment', '${today}'), ('c', 5, 'paid', '${today}'), ('d', 1, 'refunded', '${old}');
    INSERT INTO marketplace_payments VALUES ('a', '${today}'), ('c', '${today}'), ('d', '${today}');
    INSERT INTO organizer_billing_ledger (user_id, kind, amount_cents, metadata, created_at) VALUES (1, 'membership', -900, '{"role":"organizer"}', '${old}'),
      (1, 'membership', -900, '{"role":"organizer"}', '${today}'), (1, 'membership', -900, '{"role":"contributor"}', '${today}'), (5, 'membership', -900, '{"role":"organizer"}', '${today}')`);
  const { checkouts, purchases, renewals } = readAnalytics(db, { days: 7, now: NOW });
  assert.deepEqual([checkouts, purchases, renewals], [2, 1, 1]);
});

test('no numbers are shown until the older hands they need are indexed', async (t) => {
  const { db, user, hand } = setup(t);
  user(1, 3); hand(300, 1); hand(1, 1);
  const waitingFrom = (row) => db.prepare('UPDATE hand_players_progress SET next_row = ?').run(row);
  let sent;
  const route = createAnalyticsRoute({ db, json: (_res, status, body) => { sent = { status, body }; }, requireAdmin: () => ({ id: 9 }), now: () => NOW });
  const ask = async () => { await route({ method: 'GET' }, {}, new URL('http://x/api/admin/analytics?days=7')); return sent; };
  waitingFrom(2);
  assert.equal(readAnalytics(db, { days: 7, now: NOW }), null);
  assert.equal((await ask()).status, 503);
  waitingFrom(1); // Only a hand from long before is still waiting; the refusal was not kept.
  assert.equal((await ask()).status, 200);
  assert.equal(sent.body.now.hands, 1);
});

test('steady play shows no change at any time of day', (t) => {
  const { user, hand, db } = setup(t);
  user(1, 40);
  for (let quarter = 0; quarter < 4 * 20; quarter += 1) hand(quarter / 4 + 0.01, 1);
  const { now, before } = readAnalytics(db, { days: 7, now: NOW });
  assert.equal(now.hands, before.hands + 0);
});

test('who came back is counted from the day each joined, and left open until the week is over', (t) => {
  const { db, user, hand } = setup(t);
  user(1, 28); user(2, 27); // Monday 30 November and the day after.
  hand(28, 1); hand(20, 1); hand(2, 1); hand(27, 2);
  const cohorts = readAnalytics(db, { days: 7, now: NOW }).cohorts;
  assert.deepEqual(cohorts.find(({ week }) => week === '2026-11-30'), { week: '2026-11-30', joined: 2, first: 2, second: 1, fourth: null });
  assert.deepEqual(cohorts.at(-1), { week: '2026-12-28', joined: 0, first: null, second: null, fourth: null });
});

test('an old gem is still listed after thousands of play chip movements', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE transactions (id INTEGER PRIMARY KEY, user_id INTEGER, currency TEXT, amount INTEGER); CREATE INDEX idx_transactions_user ON transactions(user_id, id)');
  ensureWalletIndex(db);
  const add = db.prepare('INSERT INTO transactions (user_id, currency, amount) VALUES (?,?,1)');
  add.run(1, 'GEM'); add.run(2, 'TICKET'); add.run(1, 'USD');
  for (let index = 0; index < 2500; index += 1) add.run(1, 'PLAY');
  const rows = newestOfEachWallet(db, 1);
  assert.equal(rows.length, 102);
  assert.deepEqual(rows.slice(-2).map((row) => row.currency), ['USD', 'GEM']);
  assert.equal(rows[0].id, 2503);
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT * FROM transactions WHERE user_id = 1 AND currency = 'GEM' AND currency <> 'PLAY' ORDER BY id DESC LIMIT 100").all();
  assert.match(plan[0].detail, /idx_transactions_other_wallets/);
});
