// An organizer's PLO-6 event on a real server: hosted 6-max from the builder body, every table deals
// six hole cards under pot-limit betting, and the event finishes with its prize pool paid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const FIELD = 4;
const BUYIN = 1000;
const STACK = 1000;
const PLO6_HOLE_CARDS = 6;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer PLO-6 event runs 6-max, deals six cards under pot limit and pays out', { timeout: 240_000 }, async () => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const sockets = [];
  try {
    const admin = await srv.login('admin', 'admin123');
    const signUp = async (login) => {
      const made = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
      assert.equal(made.status, 200, JSON.stringify(made.data));
      await srv.post(`/api/admin/users/${made.data.user.id}`, { token: admin, body: { action: 'set', play_chips: 100_000 } });
      return made.data;
    };
    const organizer = await signUp('plo6_org');
    const players = [];
    for (let i = 0; i < FIELD; i++) players.push(await signUp(`plo6_p${i}`));

    const refused = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'freezeout', format: 'PLO-6', name: 'PLO-6 8-max', buyin: BUYIN, fee: 100,
      starting_stack: STACK, table_size: 8, late_reg: 0, speed: 'regular', blind_speed: 10,
    } });
    assert.equal(refused.status, 400, 'PLO-6 runs 6-max only');

    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'freezeout', format: 'PLO-6', name: 'Organizer PLO-6', buyin: BUYIN, fee: 100,
      starting_stack: STACK, table_size: 6, late_reg: 30, speed: 'hyper', blind_speed: 1,
    } });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    const row = query(srv, 'SELECT format, game FROM tournaments WHERE id=?', id)[0];
    assert.deepEqual({ ...row }, { format: 'PLO-6', game: 'omaha6' });
    query(srv, 'UPDATE tournaments SET break_sync_min=? WHERE id=?', (new Date().getUTCMinutes() + 30) % 60, id);

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    for (const p of players) {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    query(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);

    const holeCounts = new Set();
    let potLimitOnly = true;
    for (const p of players) {
      const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
      assert.equal(play.status, 200, JSON.stringify(play.data));
      const socket = srv.socket(p.token); sockets.push(socket); await socket.opened;
      const acted = new Set();
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        if (message.type === 'table_move') socket.send({ type: 'join_table', tableId: message.tableId });
        const state = message.state;
        if (message.type !== 'state' || !state?.players) return;
        if (state.potLimit !== true) potLimitOnly = false;
        const me = state.players.find((s) => s?.isMe);
        if (!me) return;
        if (me.cards?.length) holeCounts.add(me.cards.length);
        const key = `${state.id}:${state.handNo}:${state.turnNo}`;
        if (state.actor !== me.id || acted.has(key)) return;
        acted.add(key);
        // Under pot limit an all-in request is capped at the pot, so this bets the pot every time.
        socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }

    for (let i = 0; i < 900 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'completed'; i++) await wait(200);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'completed');
    assert.equal(potLimitOnly, true, 'every table state is pot limit');
    assert.deepEqual([...holeCounts], [PLO6_HOLE_CARDS], 'every dealt hand has six hole cards');
    const paid = query(srv, "SELECT COALESCE(SUM(amount),0) AS n FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout')", id)[0].n;
    assert.equal(paid, FIELD * BUYIN, 'the whole prize pool (buy-ins without fees) is paid');
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
