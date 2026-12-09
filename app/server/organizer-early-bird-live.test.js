// An organizer's Early Bird freezeout on a real server: players registered before the start sit
// down with the bonus chips, and a player who registers during late registration does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const STACK = 10_000;
const EARLY_BIRD_PCT = 20;
const EARLY_STACK = STACK + (STACK * EARLY_BIRD_PCT) / 100;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer Early Bird event gives pre-start registrants the bonus chips and late registrants none', { timeout: 120_000 }, async () => {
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
    const organizer = await signUp('eb_org');
    const early = [await signUp('eb_early0'), await signUp('eb_early1')];
    const late = await signUp('eb_late');

    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body: {
      economy: 'play_money', type: 'freezeout', name: 'Organizer Early Bird', buyin: 1000, fee: 100,
      starting_stack: STACK, table_size: 6, late_reg: 30, speed: 'regular', blind_speed: 10, early_bird_pct: EARLY_BIRD_PCT,
    } });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    assert.equal(query(srv, 'SELECT early_bird_pct FROM tournaments WHERE id=?', id)[0].early_bird_pct, EARLY_BIRD_PCT);

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    const register = async (p) => {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    };
    for (const p of early) await register(p);
    query(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'running');
    await register(late);

    // Each player's chips when they first see their own seat: stack plus anything already posted.
    const firstStack = new Map();
    for (const p of [...early, late]) {
      const play = await srv.post(`/api/tournaments/${id}/play`, { token: p.token });
      assert.equal(play.status, 200, JSON.stringify(play.data));
      const socket = srv.socket(p.token); sockets.push(socket); await socket.opened;
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        const me = message.type === 'state' ? message.state?.players?.find((s) => s?.isMe) : null;
        if (me && !firstStack.has(p.user.id)) firstStack.set(p.user.id, (me.stack || 0) + (me.bet || 0));
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }
    for (let i = 0; i < 100 && firstStack.size < 3; i++) await wait(100);

    for (const p of early) assert.equal(firstStack.get(p.user.id), EARLY_STACK, `${p.user.nick} registered before the start`);
    assert.equal(firstStack.get(late.user.id), STACK, 'a late registrant gets no Early Bird bonus');
    const birds = query(srv, 'SELECT user_id FROM tournament_reentries WHERE tournament_id=? AND early_bird=1 ORDER BY user_id', id).map((r) => r.user_id);
    assert.deepEqual(birds, early.map((p) => p.user.id).sort((a, b) => a - b));
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
