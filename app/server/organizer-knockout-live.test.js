// An organizer's Knockout event on a real server: every player carries a fixed bounty that is paid
// whole to whoever knocks them out (it never grows), the champion gets their own bounty back, and
// every chip of the buy-ins comes back out as prizes or bounties.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const FIELD = 3;
const BUYIN = 1000;
const STACK = 1000;
const BOUNTY = 400;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer Knockout event pays fixed bounties and returns every chip', { timeout: 240_000 }, async () => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const sockets = [];
  const finishes = [];
  try {
    const admin = await srv.login('admin', 'admin123');
    const signUp = async (login) => {
      const made = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
      assert.equal(made.status, 200, JSON.stringify(made.data));
      await srv.post(`/api/admin/users/${made.data.user.id}`, { token: admin, body: { action: 'set', play_chips: 100_000 } });
      return made.data;
    };
    const organizer = await signUp('ko_org');
    const players = [];
    for (let i = 0; i < FIELD; i++) players.push(await signUp(`ko_p${i}`));

    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'knockout', bounty: BOUNTY, name: 'Organizer Knockout', buyin: BUYIN, fee: 100,
      starting_stack: STACK, table_size: 6, late_reg: 30, speed: 'hyper', blind_speed: 1,
    } });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    const row = query(srv, 'SELECT mode, bounty, bounty_variant FROM tournaments WHERE id=?', id)[0];
    assert.deepEqual({ ...row }, { mode: 'BOUNTY', bounty: BOUNTY, bounty_variant: '' });
    query(srv, 'UPDATE tournaments SET break_sync_min=? WHERE id=?', (new Date().getUTCMinutes() + 30) % 60, id);

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    for (const p of players) {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    query(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);

    for (const p of players) {
      const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
      assert.equal(play.status, 200, JSON.stringify(play.data));
      const socket = srv.socket(p.token); sockets.push(socket); await socket.opened;
      const acted = new Set();
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        if (message.type === 'event' && message.event?.type === 'tourney_win') finishes.push(message.event);
        if (message.type === 'table_move') socket.send({ type: 'join_table', tableId: message.tableId });
        const state = message.state;
        if (message.type !== 'state' || !state?.players) return;
        const me = state.players.find((s) => s?.isMe);
        if (!me) return;
        const key = `${state.id}:${state.handNo}:${state.turnNo}`;
        if (state.actor !== me.id || acted.has(key)) return;
        acted.add(key);
        socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }

    for (let i = 0; i < 900 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'completed'; i++) await wait(200);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'completed');
    const bounties = query(srv, "SELECT amount FROM transactions WHERE tournament_id=? AND kind='bounty'", id).map((r) => r.amount);
    assert.equal(bounties.reduce((a, b) => a + b, 0), FIELD * BOUNTY, `every bounty is paid, saw ${JSON.stringify(bounties)}`);
    assert.ok(bounties.every((amount) => amount <= BOUNTY), 'a bounty never grows past its fixed size');
    const paid = query(srv, "SELECT COALESCE(SUM(amount),0) AS n FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout')", id)[0].n;
    assert.equal(paid, FIELD * (BUYIN - BOUNTY), 'the prize pool (buy-ins less bounties and fees) is paid');
    // The database can say completed a moment before the message reaches the browser side.
    const champion = () => finishes.find((m) => typeof m.id === 'number');
    for (let i = 0; i < 50 && !champion(); i++) await wait(100);
    const win = champion();
    assert.ok(win, 'the champion receives a finish message');
    const championBounties = query(srv, "SELECT COALESCE(SUM(amount),0) AS n FROM transactions WHERE tournament_id=? AND user_id=? AND kind='bounty'", id, win.id)[0].n;
    assert.ok(championBounties > 0, 'the champion knocked out the last opponent');
    assert.equal(win.bountyWon, championBounties, 'the finish message reports the bounties won');
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
