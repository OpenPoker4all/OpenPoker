// An organizer's time-limited PKO on a real server: hosted from the builder body with a time limit
// and 2 survivors. Players only check or fold until the clock runs out, so the cutoff (not a
// showdown) removes the two smallest stacks and rolls their bounties into the prize pool. The two
// survivors then shove until one is left, and every chip of the buy-ins (fees aside) is paid out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const FIELD = 4;
const BUYIN = 1000;
const BOUNTY = 400;
const TIME_LIMIT_MIN = 10;
const SURVIVORS = 2;
/** How long after the start the cutoff falls: the start is moved back so the test need not wait 10 minutes. */
const CUTOFF_AFTER_MS = 8_000;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function query(srv, sql, ...args) {
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try { return sql.trim().toUpperCase().startsWith('SELECT') ? db.prepare(sql).all(...args) : db.prepare(sql).run(...args); }
  finally { db.close(); }
}

test('an organizer time-limited PKO eliminates all but the top stacks at the cutoff and pays every chip', { timeout: 240_000 }, async () => {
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
    const organizer = await signUp('tl_org');
    const players = [];
    for (let i = 0; i < FIELD; i++) players.push(await signUp(`tl_p${i}`));

    const body = {
      economy: 'play_money', type: 'pko', name: 'Organizer Time Limit', buyin: BUYIN, fee: 100, bounty: BOUNTY,
      starting_stack: 10000, table_size: 6, late_reg: 5, speed: 'regular', blind_speed: 10,
      time_limit_min: TIME_LIMIT_MIN, survival_top_n: SURVIVORS,
    };
    const tooLate = await srv.post('/api/tournaments/host', { token: organizer.token, body: { ...body, late_reg: TIME_LIMIT_MIN } });
    assert.equal(tooLate.status, 400, 'late registration must close before the cutoff');
    const hosted = await srv.post('/api/tournaments/host', { token: organizer.token, body });
    assert.equal(hosted.status, 200, JSON.stringify(hosted.data));
    const id = hosted.data.id;
    const row = query(srv, 'SELECT time_limit_min, survival_top_n FROM tournaments WHERE id=?', id)[0];
    assert.deepEqual({ ...row }, { time_limit_min: TIME_LIMIT_MIN, survival_top_n: SURVIVORS });

    const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
    for (const p of players) {
      const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
      assert.equal(r.status, 200, JSON.stringify(r.data));
    }
    const cutoffAt = Date.now() + CUTOFF_AFTER_MS;
    // The organizer event keeps GG's hourly :55 break, which deals no hands for 5 minutes. A run that
    // lands in it would outlast the wait below, so this test (which is not about breaks) has none.
    query(srv, 'UPDATE tournaments SET start_at=?, break_len_min=0 WHERE id=?', new Date(cutoffAt - TIME_LIMIT_MIN * 60_000).toISOString(), id);
    for (let i = 0; i < 100 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'running'; i++) await wait(100);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'running');

    let bustedBeforeCutoff = false;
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
        const me = state.players.find((s) => s?.isMe);
        if (!me) return;
        if (Date.now() < cutoffAt && me.stack === 0 && !me.inHand) bustedBeforeCutoff = true;
        const key = `${state.id}:${state.handNo}:${state.turnNo}`;
        if (state.actor !== me.id || acted.has(key)) return;
        acted.add(key);
        // Before the cutoff nobody risks chips; after it the two survivors shove to a winner.
        const action = Date.now() >= cutoffAt ? 'allin' : ((me.bet || 0) >= (state.currentBet || 0) ? 'check' : 'fold');
        socket.send({ type: 'action', tableId: state.id, action, handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId: play.data.tableId });
    }

    for (let i = 0; i < 900 && query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status !== 'completed'; i++) await wait(200);
    assert.equal(query(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0].status, 'completed');
    assert.equal(bustedBeforeCutoff, false, 'nobody busts on cards before the cutoff');

    const rolled = query(srv, "SELECT amount FROM tournament_run_receipts WHERE tournament_id=? AND kind='survival-rollover'", id);
    assert.equal(rolled.length, 1, 'the cutoff rolled bounties into the pool once');
    assert.equal(rolled[0].amount, (FIELD - SURVIVORS) * BOUNTY, 'the two eliminated players\' untouched bounties');
    const paid = query(srv, "SELECT COALESCE(SUM(amount),0) AS n FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout','bounty','tourney_bounty','pko_winner_bounty')", id)[0].n;
    assert.equal(paid, FIELD * BUYIN, 'prizes, bounties and rolled bounties add up to every buy-in without fees');
  } finally {
    for (const s of sockets) s.close?.();
    await srv.stop();
  }
});
