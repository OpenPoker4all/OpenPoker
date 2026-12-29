// Money and identity fixes over HTTP/WS: one welcome bonus, capped play-money deposits,
// real lobby occupancy, notes/HUD keyed by account id, persisted Time Bank Cards, and an
// idempotent Add Chips.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';

const register = async (srv, login, nick = login) => (await srv.post('/api/auth/register', { body: { login, nick, password: 'secret12' } })).data.token;
const withDb = (srv, fn) => {
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return fn(db); } finally { db.close(); }
};
const userId = async (srv, token) => (await srv.get('/api/me', { token })).data.user.id;
const hostTable = async (srv, token, name) => (await srv.post('/api/tables/host', {
  token, body: { name, sb: 100, bb: 200, min_buyin: 4000, max_buyin: 20000, seats: 6 },
})).data.id;
const stateWith = (ws, match, timeoutMs) => ws.next((m) => m.type === 'state' && match(m.state), timeoutMs);

test('registration records the welcome claim, so the Cashier never pays it twice', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'welcome_once');
    const cashier = await srv.get('/api/cashier', { token });
    assert.equal(cashier.data.bonuses.find((b) => b.id === 'welcome').claimed, true);
    const before = await srv.balance(token);
    const claim = await srv.post('/api/cashier/bonus', { token, body: { id: 'welcome' } });
    assert.equal(claim.status, 409);
    assert.equal(await srv.balance(token), before);
  } finally { await srv.stop(); }
});

test('deposits are capped per request and per UTC day, keeping idempotent replays', async () => {
  const srv = await startServer({ env: {} });
  try {
    const token = await register(srv, 'capped_depositor');
    const tooBig = await srv.post('/api/cashier/deposit', { token, body: { amount: 1000001 } });
    assert.equal(tooBig.status, 400);
    // A new player starts with 6,000 Play Money, so 4,000 is left to reload up to 10,000.
    const ok = await srv.post('/api/cashier/deposit', { token, body: { amount: 400000 }, headers: { 'idempotency-key': 'dep-1' } });
    assert.equal(ok.status, 200);
    const replay = await srv.post('/api/cashier/deposit', { token, body: { amount: 400000 }, headers: { 'idempotency-key': 'dep-1' } });
    assert.equal(replay.status, 200, 'a replay of an applied deposit is not a new deposit');
    assert.equal(replay.data.replayed, true);
    const over = await srv.post('/api/cashier/deposit', { token, body: { amount: 1 }, headers: { 'idempotency-key': 'dep-2' } });
    assert.equal(over.status, 409);
    assert.match(over.data.error, /up to 10,000 Play Money/);
    const cashier = await srv.get('/api/cashier', { token });
    assert.deepEqual(cashier.data.depositLimits, { max: 1000000, dailyMax: 1000000, today: 400000 });
    assert.deepEqual(cashier.data.reload, { ceiling: 1000000, room: 0 });
  } finally { await srv.stop(); }
});

test('Play Money cannot be withdrawn and rejected attempts do not touch its ledger', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'no_fake_withdraw');
    const deposit = await srv.post('/api/cashier/deposit', { token, body: { amount: 5000, method: 'fake bank label' }, headers: { 'idempotency-key': 'free-play-topup' } });
    assert.equal(deposit.status, 200);
    const before = await srv.get('/api/cashier', { token });
    assert.ok(before.data.transactions.some((row) => row.kind === 'deposit' && row.memo === 'Free Play Money top-up' && row.currency === 'USD'));
    const rejected = await srv.post('/api/cashier/withdraw', { token, body: { amount: 100, method: 'bank' }, headers: { 'idempotency-key': 'withdraw-disabled' } });
    assert.equal(rejected.status, 409); assert.match(rejected.data.error, /no cash value.*cannot be withdrawn/i);
    const after = await srv.get('/api/cashier', { token });
    assert.equal(after.data.user.balance, before.data.user.balance);
    assert.deepEqual(after.data.transactions, before.data.transactions);
  } finally { await srv.stop(); }
});

test('private lobby has no players before a join, then reports real bots separately', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'lobby_seat');
    const tableId = await hostTable(srv, token, 'Occupancy Room');
    const idle = (await srv.get('/api/lobby', { token })).data.tables.find((t) => t.id === tableId);
    assert.equal(idle.players, 0);
    assert.deepEqual(idle.seated, []);
    assert.equal(idle.bots, 0);
    const ws = srv.socket(token);
    await ws.opened;
    ws.send({ type: 'join_table', tableId, buyin: 4000 });
    await ws.nextType('joined');
    const live = (await srv.get('/api/lobby', { token })).data.tables.find((t) => t.id === tableId);
    assert.ok(live.bots >= 1, 'bots fill some chairs');
    assert.equal(live.players, live.bots + 1, 'one human plus the bots');
    assert.equal(live.seated.length, live.players);
    assert.ok(live.seated.some((s) => s.nick === 'lobby_seat' && !s.bot && s.stack === 4000));
    await ws.close();
  } finally { await srv.stop(); }
});

test('notes follow the account through a rename and are not inherited by a new owner of the nick', async () => {
  const srv = await startServer();
  try {
    const owner = await register(srv, 'note_owner');
    const villain = await register(srv, 'villain_acct', 'OldNick');
    const villainId = await userId(srv, villain);
    assert.equal((await srv.post('/api/notes', { token: owner, body: { target: 'OldNick', note: 'calls too much', color: 'c6' } })).status, 200);
    assert.equal((await srv.post('/api/me/nick', { token: villain, body: { nick: 'NewNick' } })).status, 200);
    await register(srv, 'imposter_acct', 'OldNick');
    const { notes } = (await srv.get('/api/notes', { token: owner })).data;
    assert.equal(notes.length, 1);
    assert.equal(notes[0].target, 'NewNick', 'the note shows the current nick');
    assert.equal(notes[0].targetId, villainId);
    assert.equal(notes[0].key, `u:${villainId}`);
    // A blank note sent by key deletes it.
    await srv.post('/api/notes', { token: owner, body: { key: notes[0].key, note: '' } });
    assert.equal((await srv.get('/api/notes', { token: owner })).data.notes.length, 0);
  } finally { await srv.stop(); }
});

test('HUD stats follow the account id, not the nick', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'hud_viewer');
    const renamed = await register(srv, 'hud_renamed', 'Before');
    const renamedId = await userId(srv, renamed);
    const tableId = withDb(srv, (db) => {
      const id = db.prepare('SELECT id FROM tables WHERE enabled = 1 ORDER BY sort LIMIT 1').get().id;
      db.prepare(`INSERT INTO hands (hand_no,table_id,table_name,game,players,board,pot,result,actions) VALUES (1,?,'T','holdem',?,'',80,'{}',?)`)
        .run(id, JSON.stringify([{ id: renamedId, nick: 'Before', cards: ['Ah', 'Kh'], win: 0 }]),
          JSON.stringify([{ nick: 'Before', action: 'raise', amount: 40, street: 'preflop' }]));
      return id;
    });
    await srv.post('/api/me/nick', { token: renamed, body: { nick: 'After' } });
    await register(srv, 'hud_new_before', 'Before');
    const byId = (await srv.get(`/api/tables/${tableId}/hud?id=${renamedId}`, { token })).data.hud;
    assert.equal(byId.hands, 1);
    assert.equal(byId.pfr, 100);
    const afterNick = (await srv.get(`/api/tables/${tableId}/hud?nick=After`, { token })).data.hud;
    assert.equal(afterNick.hands, 1, 'the renamed player keeps their stats');
    const reused = (await srv.get(`/api/tables/${tableId}/hud?nick=Before`, { token })).data.hud;
    assert.equal(reused.hands, 0, 'the new owner of the old nick starts clean');
  } finally { await srv.stop(); }
});

test('a spent Time Bank Card stays spent after leaving and rejoining', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'tb_player');
    const id = await userId(srv, token);
    const tableId = await hostTable(srv, token, 'Time Bank Room');
    const ws = srv.socket(token);
    await ws.opened;
    ws.send({ type: 'join_table', tableId, buyin: 4000 });
    await ws.nextType('joined');
    const turn = await stateWith(ws, (s) => s.actor === id, 30000);
    // The card is offered only once the clock is low (TB_OFFER_SECONDS), so wait for that.
    await new Promise((r) => setTimeout(r, Math.max(0, turn.state.actionEndsAt - Date.now() - 9000)));
    ws.send({ type: 'timebank', tableId });
    await stateWith(ws, (s) => s.players.some((p) => p.id === id && p.timeBankCards === 2));
    ws.send({ type: 'leave_table', tableId });
    await stateWith(ws, (s) => !s.players.some((p) => p.id === id)).catch(() => {});
    const saved = withDb(srv, (db) => db.prepare('SELECT time_bank_cards c FROM users WHERE id = ?').get(id).c);
    assert.equal(saved, 2);
    await ws.close();
    // A fresh socket, so no state from the first sitting is still queued.
    const again = srv.socket(token);
    await again.opened;
    again.send({ type: 'join_table', tableId, buyin: 4000 });
    await again.nextType('joined');
    const rejoined = await stateWith(again, (s) => s.players.some((p) => p.id === id));
    assert.equal(rejoined.state.players.find((p) => p.id === id).timeBankCards, 2, 'no refill on rejoin');
    await again.close();
  } finally { await srv.stop(); }
});

test('an Add Chips retry with the same key debits once', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'rebuy_retry');
    const id = await userId(srv, token);
    const tableId = await hostTable(srv, token, 'Rebuy Room');
    const ws = srv.socket(token);
    await ws.opened;
    ws.send({ type: 'join_table', tableId, buyin: 4000 });
    await ws.nextType('joined');
    const before = await srv.balance(token);
    const debits = () => withDb(srv, (db) => db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id = ? AND kind = 'rebuy'").get(id).n);
    // Chips are only added outside a live hand; resend the same submission until it lands,
    // which is itself the retry being tested.
    for (let attempt = 0; attempt < 20 && debits() === 0; attempt++) {
      await stateWith(ws, (s) => {
        const me = s.players.find((p) => p.id === id);
        return me && (!me.inHand || me.folded || s.street === 'ended' || s.street === 'idle');
      }, 60000); // an idle seat now spends one Time Bank card before it folds
      ws.send({ type: 'rebuy', tableId, amount: 1000, idempotencyKey: 'dialog-1' });
      await new Promise((r) => setTimeout(r, 300));
    }
    assert.equal(debits(), 1, 'the first submission lands');
    for (let i = 0; i < 3; i++) ws.send({ type: 'rebuy', tableId, amount: 1000, idempotencyKey: 'dialog-1' });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(debits(), 1, 'replays of the same submission never debit again');
    assert.equal(before - (await srv.balance(token)), 1000);
    await ws.close();
  } finally { await srv.stop(); }
});

test('unavailable Club navigation does not prevent sign-in or session refresh', async () => {
  const srv = await startServer();
  try {
    await register(srv, 'offline_clubs');
    withDb(srv, db => db.exec('ALTER TABLE organizer_club_slugs RENAME TO unavailable_slugs'));
    const token = await srv.login('offline_clubs', 'secret12');
    const me = await srv.get('/api/me', {token});
    assert.equal(me.status, 200);
    assert.deepEqual(me.data.user.clubs, []);
    assert.equal(me.data.user.login, 'offline_clubs');
  } finally { await srv.stop(); }
});

test('a run of gems does not push Play Money out of the account history', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'gem_collector');
    const id = await userId(srv, token);
    assert.equal((await srv.post('/api/cashier/deposit', { token, body: { amount: 5000 }, headers: { 'idempotency-key': 'before-gems' } })).status, 200);
    withDb(srv, (db) => {
      const add = db.prepare("INSERT INTO transactions (user_id, kind, amount, balance_after, currency, memo) VALUES (?, 'ocean_gems', 1, 0, 'GEM', 'Ocean Rewards')");
      db.exec('BEGIN IMMEDIATE');
      for (let i = 0; i < 150; i += 1) add.run(id);
      db.exec('COMMIT');
    });
    const { transactions } = (await srv.get('/api/cashier', { token })).data;
    assert.equal(transactions.filter((row) => row.currency === 'GEM').length, 100);
    assert.ok(transactions.some((row) => row.kind === 'deposit' && row.amount === 5000));
    assert.ok(!('place' in transactions[0]));
  } finally { await srv.stop(); }
});
