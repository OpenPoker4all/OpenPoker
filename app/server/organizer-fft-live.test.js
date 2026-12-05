// An organizer's freezeout with a Featured Final Table on a real server: 7 players on two 6-max
// tables shove until 6 are left, the tables merge, and the final table turns on GG's final-table
// features: levels by hand count, a seat pick queue and a chess clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const FIELD = 7;
const TABLE_SIZE = 6;
const HANDS_PER_LEVEL = 12;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer Featured Final Table turns on GG final-table features when the tables merge', { timeout: 240_000 }, async () => {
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
    const organizer = await signUp('fft_org');
    const players = [];
    for (let i = 0; i < FIELD; i++) players.push(await signUp(`fft_p${i}`));

    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'freezeout', name: 'Organizer FFT', buyin: 1000, fee: 100,
      starting_stack: 10000, table_size: TABLE_SIZE, late_reg: 0, speed: 'regular', blind_speed: 10,
      featured_final_table: true, fft_hands_per_level: HANDS_PER_LEVEL,
    } });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    const row = query(srv, 'SELECT featured_final_table, fft_hands_per_level FROM tournaments WHERE id=?', id)[0];
    assert.deepEqual({ ...row }, { featured_final_table: 1, fft_hands_per_level: HANDS_PER_LEVEL });

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    for (const p of players) {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    query(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);

    const tablesSeen = new Set();
    let fft = null;
    let fftTableSeats = 0;
    for (const p of players) {
      const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
      assert.equal(play.status, 200, JSON.stringify(play.data));
      tablesSeen.add(play.data.tableId);
      const socket = srv.socket(p.token); sockets.push(socket); await socket.opened;
      const acted = new Set();
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        if (message.type === 'table_move') socket.send({ type: 'join_table', tableId: message.tableId });
        const state = message.state;
        if (message.type !== 'state' || !state?.players) return;
        if (state.tournament?.fft?.active && !fft) {
          fft = state.tournament.fft;
          fftTableSeats = state.players.filter((s) => s && !s.empty && s.stack > 0).length;
        }
        if (fft) return; // the final table has formed: nothing more to play for here
        const me = state.players.find((s) => s?.isMe);
        const key = `${state.id}:${state.handNo}:${state.turnNo}`;
        if (!me || state.actor !== me.id || acted.has(key)) return;
        acted.add(key);
        socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }
    assert.equal(tablesSeen.size, 2, `${FIELD} players start on two ${TABLE_SIZE}-max tables`);

    for (let i = 0; i < 600 && !fft; i++) await wait(200);
    assert.ok(fft, 'the Featured Final Table turned on');
    assert.equal(fft.levelEveryHands, HANDS_PER_LEVEL, 'final-table levels go up by hand count');
    assert.ok(fft.chessClockMs > 0, 'every finalist has a chess clock');
    assert.ok(fftTableSeats >= 2 && fftTableSeats <= TABLE_SIZE, `the finalists share one table (${fftTableSeats})`);
    assert.equal(fft.pickQueue.length, fftTableSeats, 'every finalist is in the seat pick queue');
    const stacks = fft.pickQueue.map((p) => p.stack);
    assert.deepEqual(stacks, [...stacks].sort((a, b) => a - b), 'seat picks go in stack order');
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
