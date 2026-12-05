// An organizer's N-Stack event on a real server: hosted from the builder body, each player picks
// how many of the N stacks to start with, every reserve stack joins play exactly once, and the
// event finishes with its prize pool paid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const STACK = 1000;
const N_STACKS = 3;
const START_CHOICES = [1, 2, 3];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer N-Stack event seats chosen stacks, adds every reserve once and pays out', { timeout: 180_000 }, async () => {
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
    const organizer = await signUp('ns_org');
    const players = [];
    for (let i = 0; i < START_CHOICES.length; i++) players.push(await signUp(`ns_p${i}`));

    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'nstack', n_stacks: N_STACKS, name: 'Organizer 3-Stack', buyin: 1000, fee: 100,
      starting_stack: STACK, table_size: 6, late_reg: 30, speed: 'hyper', blind_speed: 1,
    } });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    assert.equal(query(srv, 'SELECT n_stacks FROM tournaments WHERE id=?', id)[0].n_stacks, N_STACKS);
    query(srv, 'UPDATE tournaments SET break_sync_min=? WHERE id=?', (new Date().getUTCMinutes() + 30) % 60, id);

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    const offer = await srv.post(`/api/tournaments/${id}/invitation`, { token: players[0].token, body: { invite } });
    assert.deepEqual([offer.data.n_stacks, offer.data.starting_stack], [N_STACKS, STACK], 'the invitation offers the stack choice');
    const tooMany = await srv.post(`/api/tournaments/${id}/register`, { token: players[0].token, body: { invite, startStacks: N_STACKS + 1 } });
    assert.equal(tooMany.status, 400, 'more stacks than the event offers is refused');
    for (const [i, p] of players.entries()) {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite, startStacks: START_CHOICES[i] } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }

    query(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);

    const firstStack = new Map();
    const added = new Map();
    for (const p of players) {
      const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
      assert.equal(play.status, 200, JSON.stringify(play.data));
      const socket = srv.socket(p.token); sockets.push(socket); await socket.opened;
      const acted = new Set();
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        const evt = message.type === 'event' ? message.event : null;
        if (evt?.type === 'tourney_add_stack') added.set(`${evt.playerId}:${evt.reserveStacks}`, evt.stacksAdded);
        const state = message.state;
        if (message.type !== 'state' || !state?.players) return;
        const me = state.players.find((s) => s?.isMe);
        if (!me) return;
        if (!firstStack.has(p.user.id)) firstStack.set(p.user.id, (me.stack || 0) + (me.bet || 0));
        const key = `${state.id}:${state.handNo}:${state.turnNo}`;
        if (state.actor !== me.id || acted.has(key)) return;
        acted.add(key);
        socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }

    for (let i = 0; i < 750 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'completed'; i++) await wait(200);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'completed');

    for (const [i, p] of players.entries()) {
      // The first state can come after blinds or an ante were posted, so allow less than one stack off.
      const seen = firstStack.get(p.user.id);
      assert.ok(seen > (START_CHOICES[i] - 1) * STACK && seen <= START_CHOICES[i] * STACK, `${p.user.nick} starts with ${START_CHOICES[i]} stack(s), saw ${seen}`);
    }
    const reservesAdded = [...added.values()].reduce((a, b) => a + b, 0);
    const reservesOwed = START_CHOICES.reduce((a, chosen) => a + (N_STACKS - chosen), 0);
    assert.equal(reservesAdded, reservesOwed, 'every reserve stack joins play exactly once');

    const paid = query(srv, "SELECT COALESCE(SUM(amount),0) AS n FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout')", id)[0].n;
    assert.equal(paid, START_CHOICES.length * 1000, 'the whole prize pool (buy-ins without fees) is paid');
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
