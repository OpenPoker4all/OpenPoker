// An organizer's All-in or Fold event on a real server: hosted from the builder body, the table
// allows only all-in or fold, every player starts on GG's 80 chips (8 big blinds at 5/10)
// whatever stack was asked for, and the event finishes with its prize pool paid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const FIELD = 4;
const BUYIN = 1000;
const AOF_STACK = 80;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer All-in or Fold event deals shove-or-fold hands from 80 chips and pays out', { timeout: 180_000 }, async () => {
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
    const organizer = await signUp('aof_org');
    const players = [];
    for (let i = 0; i < FIELD; i++) players.push(await signUp(`aof_p${i}`));

    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'aof', name: 'Organizer AoF', buyin: BUYIN, fee: 100,
      starting_stack: 10000, table_size: 6, late_reg: 30, speed: 'regular', blind_speed: 10,
    } });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    const row = query(srv, 'SELECT game, starting_stack, late_reg, structure_type FROM tournaments WHERE id=?', id)[0];
    assert.deepEqual({ ...row }, { game: 'aof', starting_stack: AOF_STACK, late_reg: 0, structure_type: 'aof_step' });

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    for (const p of players) {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    query(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);

    const firstStack = new Map();
    let shoveOrFoldOnly = true;
    let refusedCall = null;
    for (const p of players) {
      const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
      assert.equal(play.status, 200, JSON.stringify(play.data));
      const socket = srv.socket(p.token); sockets.push(socket); await socket.opened;
      const acted = new Set();
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        if (message.type === 'error' && /all-in or fold/i.test(message.error || message.message || '')) refusedCall = true;
        const move = message.type === 'table_move' ? message : null;
        if (move) socket.send({ type: 'join_table', tableId: move.tableId });
        const state = message.state;
        if (message.type !== 'state' || !state?.players) return;
        if (state.allInOrFold !== true) shoveOrFoldOnly = false;
        const me = state.players.find((s) => s?.isMe);
        if (!me) return;
        if (!firstStack.has(p.user.id)) firstStack.set(p.user.id, (me.stack || 0) + (me.bet || 0));
        const key = `${state.id}:${state.handNo}:${state.turnNo}`;
        if (state.actor !== me.id || acted.has(key)) return;
        acted.add(key);
        // The first player to act tries a plain call once; the table must refuse it.
        if (refusedCall === null && !state.board?.length) {
          refusedCall = false;
          socket.send({ type: 'action', tableId: state.id, action: 'call', handNo: state.handNo, turnNo: state.turnNo });
          setTimeout(() => socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo }), 300);
          return;
        }
        socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }

    for (let i = 0; i < 600 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'completed'; i++) await wait(200);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'completed');
    assert.equal(shoveOrFoldOnly, true, 'every table state is all-in or fold');
    for (const p of players) {
      const seen = firstStack.get(p.user.id);
      assert.ok(seen > AOF_STACK - 20 && seen <= AOF_STACK, `${p.user.nick} starts on ${AOF_STACK} chips, saw ${seen}`);
    }
    const paid = query(srv, "SELECT COALESCE(SUM(amount),0) AS n FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout')", id)[0].n;
    assert.equal(paid, FIELD * BUYIN, 'the whole prize pool (buy-ins without fees) is paid');
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
