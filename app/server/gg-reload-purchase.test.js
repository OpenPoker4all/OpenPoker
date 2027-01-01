// Codex audits of PR #222: a rebuy or add-on answered twice (a retry after a lost response, the
// prompt and the corner button, two tabs) is one purchase. The retry gets the first result back
// from the decision's receipt, paid or free, and the table tells the client which route sells the
// reload, in which currency, and that no offer is open for a player with chips.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const FIELD = 3;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const open = (srv, readOnly) => {
  const conn = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'), { readOnly });
  conn.exec('PRAGMA busy_timeout = 5000');
  return conn;
};
function update(srv, sql, ...args) { const h = open(srv, false); try { h.prepare(sql).run(...args); } finally { h.close(); } }
function read(srv, sql, ...args) { const h = open(srv, true); try { return h.prepare(sql).all(...args); } finally { h.close(); } }

/** A running Play Money rebuy + add-on event with FIELD funded players; `breakNow` opens the break as play starts. */
async function running(tag, { breakNow = false } = {}) {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const admin = await srv.login('admin', 'admin123');
  const reg = (login) => srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } }).then((r) => r.data);
  const organizer = await reg(`${tag}_org`);
  const players = [];
  for (let i = 0; i < FIELD; i++) {
    const p = await reg(`${tag}_p${i}`);
    await srv.post(`/api/admin/users/${p.user.id}`, { token: admin, body: { action: 'set', play_chips: 100_000 } });
    players.push(p);
  }
  const made = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
    name: `${tag} reloads`, type: 'rebuy_addon', economy: 'play_money', buyin: 1000, fee: 100, starting_stack: 1000,
    table_size: 6, late_reg: 30, speed: 'hyper', blind_speed: 1,
    rebuy_max: 2, rebuy_until_level: 1, rebuy_cost: 1000, rebuy_chips: 1000, addon_chips: 1500, addon_cost: 0, addon_fee: 500,
  } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const id = made.data.id;
  if (breakNow) update(srv, 'UPDATE tournaments SET break_sync_min=?, break_len_min=1 WHERE id=?', new Date(Date.now() + 2000).getUTCMinutes(), id);
  else update(srv, 'UPDATE tournaments SET break_sync_min=? WHERE id=?', (new Date().getUTCMinutes() + 30) % 60, id);
  const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
  for (const p of players) assert.equal((await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } })).status, 200);
  update(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
  for (let i = 0; i < 100 && read(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0]?.status !== 'running'; i++) await wait(100);
  const hero = players[0];
  const play = await srv.post(`/api/tournaments/${id}/play`, { token: hero.token });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  return { srv, id, hero, tableId: play.data.tableId, players };
}

test('one rebuy decision is charged once, a retry gets its first result, and the table names the route and currency', { timeout: 60_000 }, async () => {
  const { srv, id, hero, tableId } = await running('rp');
  const sockets = [];
  try {
    // The table state says how and in what the reload is sold, and that no offer is open.
    const socket = srv.socket(hero.token); sockets.push(socket); await socket.opened;
    socket.send({ type: 'join_table', tableId });
    const { state } = await socket.next((m) => m.type === 'state' && m.state?.tournament?.id === id, 10_000);
    assert.equal(state.tournament.reloadVia, 'tournament');
    assert.equal(state.tournament.reloadCurrency, 'PLAY');
    assert.equal(state.tournament.addonCost, 0, 'an explicit zero add-on cost is quoted as zero');
    assert.equal(state.players.find((p) => p.isMe).rebuyOfferUntil, 0, 'a player with chips has no open rebuy offer');

    // The response to the first request is "lost": the retry with the same key gets that result.
    const key = 'topup-test-1';
    const first = await srv.post(`/api/tournaments/${id}/rebuy`, { token: hero.token, body: { idempotencyKey: key } });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    const again = await srv.post(`/api/tournaments/${id}/rebuy`, { token: hero.token, headers: { 'idempotency-key': key } });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.equal(again.data.duplicate, true);
    assert.deepEqual({ stack: again.data.stack, rebuysUsed: again.data.rebuysUsed, prizePool: again.data.prizePool },
      { stack: first.data.stack, rebuysUsed: first.data.rebuysUsed, prizePool: first.data.prizePool }, 'the first result, not the current seat');

    const rows = read(srv, "SELECT amount, reference FROM transactions WHERE user_id=? AND kind='tourney_rebuy'", hero.user.id);
    assert.equal(rows.length, 1, 'charged once');
    assert.equal(rows[0].amount, -1000);
    assert.equal(read(srv, 'SELECT rebuys FROM tournament_reentries WHERE tournament_id=? AND user_id=?', id, hero.user.id)[0].rebuys, 1);
    assert.equal(read(srv, 'SELECT COUNT(*) n FROM tourney_reload_receipts WHERE user_id=?', hero.user.id)[0].n, 1);

    // A new decision is a new purchase, refused on its own merits (the stack is above the start).
    const other = await srv.post(`/api/tournaments/${id}/rebuy`, { token: hero.token, body: { idempotencyKey: 'topup-test-2' } });
    assert.equal(other.status, 409, JSON.stringify(other.data));
    assert.equal(read(srv, "SELECT COUNT(*) n FROM transactions WHERE user_id=? AND kind='tourney_rebuy'", hero.user.id)[0].n, 1);
  } finally {
    for (const s of sockets) await s.close();
    await srv.stop();
  }
});

test('a free add-on retried after a lost response gets its receipt, not a refusal or a second add-on', { timeout: 120_000 }, async () => {
  const { srv, id, hero } = await running('fa', { breakNow: true });
  try {
    update(srv, 'UPDATE tournaments SET addon_cost=0, addon_fee=0 WHERE id=?', id);
    const key = 'break-test-1';
    let first = null;
    for (let i = 0; i < 120 && first?.status !== 200; i++) {
      first = await srv.post(`/api/tournaments/${id}/addon`, { token: hero.token, body: { idempotencyKey: key } });
      if (first.status !== 200) await wait(500);
    }
    assert.equal(first.status, 200, JSON.stringify(first.data));
    const again = await srv.post(`/api/tournaments/${id}/addon`, { token: hero.token, body: { idempotencyKey: key } });
    assert.equal(again.status, 200, JSON.stringify(again.data));
    assert.equal(again.data.duplicate, true);
    assert.equal(again.data.stack, first.data.stack, 'the first result');
    assert.equal(read(srv, "SELECT COUNT(*) n FROM transactions WHERE user_id=? AND kind='tourney_addon'", hero.user.id)[0].n, 0, 'nothing to charge');
    assert.equal(read(srv, 'SELECT addon FROM tournament_reentries WHERE tournament_id=? AND user_id=?', id, hero.user.id)[0].addon, 1);
    const other = await srv.post(`/api/tournaments/${id}/addon`, { token: hero.token, body: { idempotencyKey: 'break-test-2' } });
    assert.equal(other.status, 409, 'one add-on per player');
  } finally {
    await srv.stop();
  }
});

for (const expired of [false, true]) test(`restart with a ${expired ? 'lapsed' : 'live'} rebuy offer preserves the decision and finish`, async () => {
  const { srv, id, hero, tableId, players } = await running(expired ? 'past' : 'live');
  await srv.stop();
  const offerUntil = Date.now() + (expired ? -1000 : 25000);
  const seats = players.map(({ user }, seat) => ({
    id: user.id, nick: user.nick, seat, stack: seat === 0 ? 0 : seat === 1 ? 2000 : 1000,
    ...(seat === 0 ? { rebuyOfferUntil: offerUntil, rebuyPrompted: true } : {}),
  }));
  const snapshot = { version: 1, entrants: FIELD, level: 1, finished: [], flights: [{ id: tableId, index: 1, players: seats }] };
  update(srv, "INSERT OR REPLACE INTO tourney_state(tournament_id,state,updated_at) VALUES(?,?,datetime('now'))", id, JSON.stringify(snapshot));
  const resumed = await startServer({ dataDir: srv.dataDir, env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const socket = resumed.socket(hero.token);
  const post = (path, body) => resumed.post('/api/tournaments/' + id + path, { token: hero.token, body });
  try {
    await socket.opened;
    socket.send({ type: 'join_table', tableId, rejoin: true });
    if (!expired) {
      const { state } = await socket.nextType('state');
      assert.equal(state.players.find(p => p.isMe).rebuyOfferUntil, offerUntil);
      assert.equal((await post('/rebuy/decline', { offerUntil: offerUntil - 1 })).status, 409);
      assert.equal((await post('/rebuy/decline', { offerUntil })).status, 200);
      assert.equal((await post('/rebuy/decline', { offerUntil })).data.duplicate, true);
    }
    const buy = await post('/rebuy', { idempotencyKey: 'bust-' + offerUntil });
    assert.ok([400, 409].includes(buy.status), JSON.stringify(buy.data));
    const { finish } = await socket.next(m => m.type === 'tournament_finish', 6000);
    assert.equal(finish.id, hero.user.id);
    assert.equal(finish.place, FIELD);
    assert.equal(finish.provisional, true);
    assert.equal(read(resumed, "SELECT COUNT(*) n FROM transactions WHERE tournament_id=? AND kind='tourney_rebuy'", id)[0].n, 0);
  } finally { await socket.close(); await resumed.stop(); }
});

test('a player who rejoins a provisional finish receives their final result on that socket', async () => {
  const { srv, id, hero, tableId, players } = await running('reconnect');
  await srv.stop();
  const offerUntil = Date.now() + 30000;
  const snapshot = {
    version: 1, entrants: FIELD, level: 1,
    finished: [{ id: hero.user.id, nick: hero.user.nick, tableId, place: 3, payout: 0 }],
    flights: [{ id: tableId, index: 1, players: [
      { id: players[1].user.id, nick: players[1].user.nick, seat: 1, stack: 3000 },
      { id: players[2].user.id, nick: players[2].user.nick, seat: 2, stack: 0, rebuyOfferUntil: offerUntil, rebuyPrompted: true },
    ] }],
  };
  update(srv, "INSERT OR REPLACE INTO tourney_state(tournament_id,state,updated_at) VALUES(?,?,datetime('now'))", id, JSON.stringify(snapshot));
  const resumed = await startServer({ dataDir: srv.dataDir, env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const socket = resumed.socket(hero.token);
  try {
    await socket.opened;
    socket.send({ type: 'join_table', tableId, rejoin: true });
    const first = await socket.nextType('tournament_finish');
    assert.equal(first.finish.provisional, true);
    const decline = await resumed.post('/api/tournaments/' + id + '/rebuy/decline', { token: players[2].token, body: { offerUntil } });
    assert.equal(decline.status, 200);
    const final = await socket.next(m => m.type === 'tournament_finish' && !m.finish.provisional, 8000);
    assert.equal(final.finish.id, hero.user.id);
    assert.equal(final.finish.place, 3);
    assert.equal(final.finish.payout, read(resumed, "SELECT amount FROM transactions WHERE tournament_id=? AND user_id=? AND kind='tourney_payout'", id, hero.user.id)[0].amount);
  } finally { await socket.close(); await resumed.stop(); }
});
