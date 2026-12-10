// SPDX-License-Identifier: AGPL-3.0-only
// A hard stop (kill, out of memory, power loss) between a knockout hand and its post-hand tick.
// The regular PKO settles bounties in its own ledger from the pot that decided the knockout,
// and that pot lives only in memory. After the restart the knockout must still be paid to the
// player who won it, as a knockout, and not be left for the champion.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { sleep, startServer } from './test-helpers.js';

const BUYIN = 100;
const BOUNTY = BUYIN / 2;
const KNOCKOUT_DEADLINE_MS = 60_000;
const FINISH_DEADLINE_MS = 30_000;
const POLL_MS = 25;
const SOCKET_CLOSED = 3;

/** A socket whose server was killed has closed by itself; the helper's close() would wait forever for it. */
const closeSocket = (socket) => (socket.ws.readyState === SOCKET_CLOSED ? Promise.resolve() : socket.close());

async function waitFor(check, deadlineMs, what) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(POLL_MS);
  }
  assert.fail(`timed out waiting for ${what}`);
}

test('a knockout whose server is killed before the post-hand tick is still paid to its winner after the restart', { timeout: 150_000 }, async () => {
  let srv = await startServer();
  const { dataDir } = srv;
  const sockets = [];
  let db = null;
  try {
    const owner = await srv.login('DansiDanutz', 'ggpoker');
    const admin = await srv.login('admin', 'admin123');
    const id = 'knockout-crash';
    const path = `/api/tournaments/${id}`;
    const post = async (route, token, body = {}) => {
      const r = await srv.post(route, { token, body });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data;
    };
    // Heads-up with equal stacks. Both players move all-in whenever it is their turn, so the
    // first hand that is not a split pot busts one of them.
    await post('/api/admin/tournaments', admin, { id, name: 'Knockout crash', mode: 'BOUNTY', buyin: BUYIN,
      fee: 10, max_players: 2, starting_stack: 1000, start_at: new Date(Date.now() + 3_600_000).toISOString() });
    for (const token of [owner, admin]) await post(`${path}/register`, token);
    srv.makeDue(id);

    const seen = { loser: null, winner: null };
    for (const token of [owner, admin]) {
      const { tableId } = await post(`${path}/play`, token);
      const socket = srv.socket(token); sockets.push(socket); await socket.opened;
      const acted = new Set();
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        const state = message.type === 'state' ? message.state : null;
        const me = state?.players?.find((p) => p?.isMe);
        if (!me) return;
        if (state.street === 'ended' && me.stack === 0) {
          if (seen.loser !== null) return;
          seen.loser = me.id;
          seen.winner = state.players.find((p) => p?.id && p.id !== me.id)?.id ?? null;
          return;
        }
        const turn = `${state.handNo}:${state.turnNo}`;
        if (state.actor !== me.id || acted.has(turn)) return;
        acted.add(turn);
        socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId });
    }

    db = new DatabaseSync(join(dataDir, 'ggpoker.db'), { readOnly: true });
    db.exec('PRAGMA busy_timeout = 5000');
    const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status;
    const rows = (kind) => db.prepare('SELECT user_id, amount, reference FROM transactions WHERE tournament_id=? AND kind=? ORDER BY id')
      .all(id, kind).map((row) => ({ ...row }));
    // The room is saved shortly after the hand, with the loser still seated on no chips. The
    // post-hand tick that pays the knockout comes seconds later: the server dies in between.
    const savedWithTheBust = () => {
      const row = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(id);
      const players = row ? JSON.parse(row.state).flights.flatMap((flight) => flight.players) : [];
      return players.some((player) => player.stack === 0);
    };
    await waitFor(() => seen.loser !== null && savedWithTheBust(), KNOCKOUT_DEADLINE_MS, 'a room saved after the knockout hand');
    await srv.stop('SIGKILL');
    assert.deepEqual(rows('bounty'), [], 'the server stopped before the knockout was paid');
    assert.notEqual(status(), 'completed');

    srv = await startServer({ dataDir });
    await waitFor(() => status() === 'completed', FINISH_DEADLINE_MS, 'the restored event to finish');

    const bounties = rows('bounty');
    const run = db.prepare('SELECT start_at FROM tournaments WHERE id=?').get(id).start_at;
    // The knockout pays half of the loser's head to the winner; the champion keeps the rest.
    assert.deepEqual(bounties.map((row) => [row.user_id, row.amount]),
      [[seen.winner, Math.ceil(BOUNTY / 2)], [seen.winner, 2 * BOUNTY - Math.ceil(BOUNTY / 2)]],
      `the interrupted knockout is paid to its winner, saw ${JSON.stringify(bounties)}`);
    assert.equal(bounties[0].reference, `bounty:${id}@${run}:${seen.loser}:${seen.winner}`,
      'the first payment is the knockout itself, not the champion collecting an unpaid head');
    const prizes = ['tourney_win', 'tourney_payout'].flatMap((kind) => rows(kind)).filter((row) => row.amount > 0);
    assert.deepEqual(prizes.map((row) => [row.user_id, row.amount]), [[seen.winner, 2 * (BUYIN - BOUNTY)]],
      `the player still holding chips wins the event, saw ${JSON.stringify(prizes)}`);
  } finally {
    db?.close();
    await Promise.all(sockets.map(closeSocket));
    await srv.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
