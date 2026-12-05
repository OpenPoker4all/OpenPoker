// An organizer's Flipout event on a real server: hosted from the builder body, every hand puts
// every player all-in before the flop with nobody asked to act, and the event finishes with its
// prize pool paid. Nobody sends an action: the table plays itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const FIELD = 4;
const BUYIN = 1000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer Flipout deals every hand all-in with no decisions and pays out', { timeout: 180_000 }, async () => {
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
    const organizer = await signUp('flipout_org');
    const players = [];
    for (let i = 0; i < FIELD; i++) players.push(await signUp(`flipout_p${i}`));

    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'flipout', name: 'Organizer Flipout', buyin: BUYIN, fee: 100,
      starting_stack: 2000, table_size: 9, late_reg: 30, speed: 'regular', blind_speed: 10,
    } });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    const row = query(srv, 'SELECT mode, game, late_reg, structure_type, break_every_min FROM tournaments WHERE id=?', id)[0];
    assert.deepEqual({ ...row }, { mode: 'FLIPOUT', game: 'holdem', late_reg: 0, structure_type: 'hyper', break_every_min: 0 });

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    for (const p of players) {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    query(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);

    let askedToAct = false;
    let preflopFolds = false;
    let handsSeen = 0;
    let allInShowdowns = 0;
    for (const p of players) {
      const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
      assert.equal(play.status, 200, JSON.stringify(play.data));
      const socket = srv.socket(p.token); sockets.push(socket); await socket.opened;
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        if (message.type === 'table_move') socket.send({ type: 'join_table', tableId: message.tableId });
        const state = message.state;
        if (message.type !== 'state' || !state?.players) return;
        const me = state.players.find((s) => s?.isMe);
        if (me && state.actor === me.id) askedToAct = true;
        if (state.street === 'showdown' || state.street === 'ended') {
          handsSeen = Math.max(handsSeen, Number(state.handNo) || 0);
          const dealt = state.players.filter((s) => s && s.inHand);
          if (dealt.some((s) => s.folded)) preflopFolds = true;
          if (dealt.length >= 2 && dealt.every((s) => s.allIn)) allInShowdowns += 1;
        }
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }

    for (let i = 0; i < 600 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'completed'; i++) await wait(200);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'completed');
    assert.ok(handsSeen >= 1, 'players watched the hands run out');
    assert.equal(askedToAct, false, 'nobody is ever asked to act');
    assert.equal(preflopFolds, false, 'nobody folds: every hand is all-in');
    assert.ok(allInShowdowns >= 1, 'every player dealt in is all-in at showdown');
    const paid = query(srv, "SELECT COALESCE(SUM(amount),0) AS n FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout')", id)[0].n;
    assert.equal(paid, FIELD * BUYIN, 'the whole prize pool (buy-ins without fees) is paid');
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
