import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { startServer } from './test-helpers.js';

test('seeded Play Money Short Deck bounty registration is idempotency-safe and refunds PLAY chips', async (t) => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  t.after(() => db.close());
  t.after(async () => { await srv.stop(); await rm(srv.dataDir, { recursive: true, force: true }); });

  const registered = await srv.post('/api/auth/register', {
    body: { login: 'pko_route_player', nick: 'PKO Route Player', password: 'pko-route-test-password' },
  });
  assert.equal(registered.status, 200, JSON.stringify(registered.data));
  const token = registered.data.token;
  const id = registered.data.user.id;
  const before = db.prepare('SELECT balance / 100 AS play_chips, balance FROM users WHERE id=?').get(id);
  assert.equal(typeof before.play_chips, 'number');
  // Seed only this disposable fixture's Play Money wallet; production balances
  // and organizer Cash Chips remain untouched by the route test.
  db.prepare('UPDATE users SET balance=?*100 WHERE id=?').run(5000, id);
  before.play_chips = 5000; before.balance = 500000;

  const lobby = await srv.get('/api/tournaments');
  assert.equal(lobby.status, 200);
  const seeded = lobby.data.tournaments.find((row) => row.id === 'play-short-deck-bounty');
  assert.ok(seeded, 'the seeded Play Money Short Deck bounty must be visible');
  assert.equal(seeded.game, 'shortdeck');
  assert.equal(seeded.mode, 'BOUNTY');
  assert.equal(seeded.ruleset, 'play_short_deck_pko');
  assert.equal(seeded.bounty, 500);

  const entryCost = seeded.buyin + seeded.fee;
  const join = await srv.post('/api/tournaments/play-short-deck-bounty/register', { token });
  assert.equal(join.status, 200, JSON.stringify(join.data));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(seeded.id, id).n, 1);
  assert.equal(db.prepare('SELECT entries FROM play_pko_entries WHERE tournament_id=? AND user_id=?').get(seeded.id, id).entries, 1);
  const afterJoin = db.prepare('SELECT balance / 100 AS play_chips, balance FROM users WHERE id=?').get(id);
  assert.equal(afterJoin.play_chips, before.play_chips - entryCost);
  assert.equal(afterJoin.balance, before.balance-entryCost*100, 'Play Money entry must not alter Cash balance');
  const buyin = db.prepare("SELECT amount,currency FROM transactions WHERE user_id=? AND kind='tourney_buyin' AND tournament_id=? ORDER BY id DESC LIMIT 1").get(id, seeded.id);
  assert.equal(buyin.amount, -entryCost);
  assert.equal(buyin.currency, 'PLAY');

  const duplicate = await srv.post('/api/tournaments/play-short-deck-bounty/register', { token });
  assert.equal(duplicate.status, 400);
  assert.match(String(duplicate.data.error), /already registered/i);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(seeded.id, id).n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM transactions WHERE user_id=? AND kind=\'tourney_buyin\' AND tournament_id=?').get(id, seeded.id).n, 1);

  const cancel = await srv.post('/api/tournaments/play-short-deck-bounty/unregister', { token });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(seeded.id, id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM play_pko_entries WHERE tournament_id=? AND user_id=?').get(seeded.id, id).n, 0);
  const afterCancel = db.prepare('SELECT balance / 100 AS play_chips, balance FROM users WHERE id=?').get(id);
  assert.deepEqual(afterCancel, before, 'unregister returns the exact Play Money entry cost');
  const refund = db.prepare("SELECT amount,currency FROM transactions WHERE user_id=? AND kind='tourney_refund' AND tournament_id=? ORDER BY id DESC LIMIT 1").get(id, seeded.id);
  assert.equal(refund.amount, entryCost);
  assert.equal(refund.currency, 'PLAY');

  const secondCancel = await srv.post('/api/tournaments/play-short-deck-bounty/unregister', { token });
  assert.equal(secondCancel.status, 400);
});

test('SuperAdmin creates the fixed Play Money Short Deck Bounty preset without aliasing generic bounty', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const created = await srv.post('/api/admin/tournaments', { token: admin, body: { preset: 'play_short_deck_pko', name: 'Admin PKO', start_at: new Date(Date.now() + 7200000).toISOString() } });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    const row = db.prepare('SELECT * FROM tournaments WHERE id=?').get(created.data.id);
    assert.deepEqual({ game: row.game, mode: row.mode, ruleset: row.ruleset, buyin: row.buyin, fee: row.fee, bounty: row.bounty, max_players: row.max_players, play_money: row.play_money }, { game: 'shortdeck', mode: 'BOUNTY', ruleset: 'play_short_deck_pko', buyin: 994, fee: 86, bounty: 500, max_players: 144, play_money: 1 });
    db.close();
  } finally { await srv.stop(); }
});
