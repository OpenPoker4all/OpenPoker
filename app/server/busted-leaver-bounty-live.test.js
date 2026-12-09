// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { sleep, startServer } from './test-helpers.js';

const BUYIN = 100;
const BOUNTY = BUYIN / 2;
const FINISH_DEADLINE_MS = 60_000;

test('a knocked-out player who leaves the table before the post-hand tick is still settled as a knockout', { timeout: 120_000 }, async () => {
  const srv = await startServer();
  const sockets = [];
  try {
    const owner = await srv.login('DansiDanutz', 'ggpoker');
    const admin = await srv.login('admin', 'admin123');
    const id = 'busted-leaver';
    const path = `/api/tournaments/${id}`;
    const post = async (route, token, body = {}) => {
      const r = await srv.post(route, { token, body });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      return r.data;
    };
    // Heads-up with equal stacks. Both players move all-in whenever it is their turn, so a hand
    // only plays out once both are connected, and the first one that is not a split pot busts one.
    await post('/api/admin/tournaments', admin, { id, name: 'Busted leaver', mode: 'BOUNTY', buyin: BUYIN,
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
          // The hand is over and this player lost everything: they are out, but the table has
          // not run its post-hand tick yet. Leaving now is what closing the table page does.
          if (seen.loser !== null) return;
          seen.loser = me.id;
          seen.winner = state.players.find((p) => p?.id && p.id !== me.id)?.id ?? null;
          socket.send({ type: 'leave_table', tableId: state.id });
          return;
        }
        const turn = `${state.handNo}:${state.turnNo}`;
        if (state.actor !== me.id || acted.has(turn)) return;
        acted.add(turn);
        socket.send({ type: 'action', tableId: state.id, action: 'allin', handNo: state.handNo, turnNo: state.turnNo });
      });
      socket.send({ type: 'join_table', tableId });
    }

    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'), { readOnly: true });
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const status = db.prepare('SELECT status FROM tournaments WHERE id=?');
      const deadline = Date.now() + FINISH_DEADLINE_MS;
      while (status.get(id).status !== 'completed' && Date.now() < deadline) await sleep(150);
      assert.equal(status.get(id).status, 'completed');
      assert.ok(seen.loser && seen.winner, 'the loser left while still seated after the hand');

      const rows = (kind) => db.prepare('SELECT user_id, amount, reference FROM transactions WHERE tournament_id=? AND kind=? ORDER BY id')
        .all(id, kind).map((row) => ({ ...row }));
      const bounties = rows('bounty');
      const run = db.prepare('SELECT start_at FROM tournaments WHERE id=?').get(id).start_at;
      // The knockout pays half of the loser's head to the winner; the champion keeps the rest.
      assert.deepEqual(bounties.map((row) => [row.user_id, row.amount]),
        [[seen.winner, Math.ceil(BOUNTY / 2)], [seen.winner, 2 * BOUNTY - Math.ceil(BOUNTY / 2)]],
        `the knockout of the player who left is paid to its winner, saw ${JSON.stringify(bounties)}`);
      assert.equal(bounties[0].reference, `bounty:${id}@${run}:${seen.loser}:${seen.winner}`,
        'the first payment is the knockout itself, not the champion collecting an unpaid head');
      const prizes = ['tourney_win', 'tourney_payout'].flatMap((kind) => rows(kind)).filter((row) => row.amount > 0);
      assert.deepEqual(prizes.map((row) => [row.user_id, row.amount]), [[seen.winner, 2 * (BUYIN - BOUNTY)]],
        `the player still holding chips wins the event, saw ${JSON.stringify(prizes)}`);
    } finally { db.close(); }
  } finally {
    await Promise.all(sockets.map((socket) => socket.close()));
    await srv.stop();
    rmSync(srv.dataDir, { recursive: true, force: true });
  }
});
