// An organizer's Shootout on a real server: hosted from the builder body with no late
// registration, the field starts on two tables, each table plays to one winner, the winners meet
// at a new final table, and the event finishes with its prize pool paid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const FIELD = 7;
const SEATS = 6;
const BUYIN = 1000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer Shootout plays each table to one winner, then a final table, and pays out', { timeout: 240_000 }, async () => {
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
    const organizer = await signUp('so_org');
    const players = [];
    for (let i = 0; i < FIELD; i++) players.push(await signUp(`so_p${i}`));

    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'shootout', name: 'Organizer Shootout', buyin: BUYIN, fee: 100,
      starting_stack: 1000, table_size: SEATS, late_reg: 30, speed: 'hyper', blind_speed: 1,
    } });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    const row = query(srv, 'SELECT mode, late_reg, seats_per_table FROM tournaments WHERE id=?', id)[0];
    assert.deepEqual({ ...row }, { mode: 'SHOOTOUT', late_reg: 0, seats_per_table: SEATS }, 'no late registration even when asked');
    query(srv, 'UPDATE tournaments SET break_sync_min=? WHERE id=?', (new Date().getUTCMinutes() + 30) % 60, id);

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    for (const p of players) {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    query(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);

    const firstTables = new Set();
    const seenTables = new Set();
    for (const p of players) {
      const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
      assert.equal(play.status, 200, JSON.stringify(play.data));
      firstTables.add(play.data.tableId);
      const socket = srv.socket(p.token); sockets.push(socket); await socket.opened;
      const acted = new Set();
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        // A table winner is moved to the next round's table, as the client follows it.
        const move = message.type === 'table_move' ? message : message.event?.type === 'table_move' ? message.event : null;
        if (move) socket.send({ type: 'join_table', tableId: move.tableId });
        const state = message.state;
        if (message.type !== 'state' || !state?.players) return;
        const me = state.players.find((s) => s?.isMe);
        if (!me) return;
        seenTables.add(state.id);
        const key = `${state.id}:${state.handNo}:${state.turnNo}`;
        if (state.actor !== me.id || acted.has(key)) return;
        acted.add(key);
        socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }
    assert.equal(firstTables.size, 2, `${FIELD} players on ${SEATS}-seat tables start on two tables`);

    for (let i = 0; i < 1000 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'completed'; i++) await wait(200);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'completed');
    assert.ok([...seenTables].some((t) => !firstTables.has(t)), 'the table winners met at a new final table');

    const paid = query(srv, "SELECT COALESCE(SUM(amount),0) AS n FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout')", id)[0].n;
    assert.equal(paid, FIELD * BUYIN, 'the whole prize pool (buy-ins without fees) is paid');
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
