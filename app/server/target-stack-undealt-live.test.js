import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { sleep, startServer } from './test-helpers.js';

// End-to-end: a Target Stack Satellite ends in the very hand a late entrant arrived during.
// The entrant paid, holds a full stack and was never dealt a card, so the entry comes back.

const TARGET = 1800;
const BUYIN = 100;
// Two equal stacks all-in end the satellite unless they split the pot; a split is played again.
const ATTEMPTS = 6;
// Generous for a loaded runner; a passing run needs a few seconds in all.
const HAND_WAIT_MS = 30_000;
const CLOSE_WAIT_MS = 45_000;

async function until(read, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    assert.ok(Date.now() < deadline, 'Timed out waiting for ' + what);
    await sleep(50);
  }
}

async function guest(srv) {
  const made = await srv.post('/api/auth/guest', { body: {} });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  return { id: made.data.user.id, balance: made.data.user.balance, auth: { token: made.data.token } };
}

async function takeSeat(srv, route, player) {
  const registered = await srv.post(route + '/register', player.auth);
  assert.equal(registered.status, 200, JSON.stringify(registered.data));
  const played = await srv.post(route + '/play', player.auth);
  assert.equal(played.status, 200, JSON.stringify(played.data));
  return played.data.tableId;
}

/** A seated player who, once armed, moves all-in at every decision. */
async function shover(srv, player, tableId) {
  const socket = srv.socket(player.auth.token);
  const acted = new Set();
  let latest = null, armed = false;
  const shove = () => {
    if (!armed || latest?.actor !== player.id) return;
    const turn = latest.handNo + ':' + latest.turnNo;
    if (acted.has(turn)) return;
    acted.add(turn);
    socket.send({ type: 'action', action: 'allin', tableId: latest.id, handNo: latest.handNo, turnNo: latest.turnNo });
  };
  socket.ws.on('message', (raw) => {
    const message = JSON.parse(String(raw));
    if (message.type !== 'state') return;
    latest = message.state;
    shove();
  });
  await socket.opened;
  socket.send({ type: 'join_table', tableId });
  return { state: () => latest, arm: () => { armed = true; shove(); }, close: () => socket.close() };
}

/**
 * Two entrants start a hand, a third sits down during it, and the two move all-in.
 * Resolves with the players when that hand left the late entrant as the only one with chips,
 * and with null when it did not (a split pot), so the caller plays a fresh satellite.
 */
async function lateEntrantOutlastsTheField(srv, db, id) {
  const route = '/api/tournaments/' + id;
  db.prepare(`INSERT INTO tournaments(id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,mode,ruleset,ticket,play_money)
    VALUES(?,?,'holdem',?,0,0,?,'running',60,0,1000,10,30,'SATELLITE','play_target_satellite',?,1)`)
    .run(id, id, BUYIN, new Date(Date.now() - 60_000).toISOString(), 'target_stack:' + TARGET);
  const dealt = [await guest(srv), await guest(srv)], late = await guest(srv);
  const shovers = [];
  try {
    for (const player of dealt) shovers.push(await shover(srv, player, await takeSeat(srv, route, player)));
    const open = await until(() => shovers.map((s) => s.state()).find((state) => state?.actor && state.handNo > 0), HAND_WAIT_MS, 'a hand between the first two entrants');
    await takeSeat(srv, route, late);
    for (const s of shovers) s.arm();
    const saved = await until(() => db.prepare('SELECT players FROM hands WHERE tournament_id=? AND hand_no=?').get(id, open.handNo), HAND_WAIT_MS, 'the all-in hand to be saved');
    const inHand = JSON.parse(saved.players).filter((p) => p.inHand);
    assert.deepEqual(inHand.map((p) => p.id).sort(), dealt.map((p) => p.id).sort(), 'The late entrant sat down during the hand and was not dealt in');
    const withChips = inHand.filter((p) => p.stack > 0);
    if (withChips.length !== 1 || withChips[0].stack < TARGET) return null;
    await until(() => db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status === 'completed', CLOSE_WAIT_MS, 'the satellite to close');
    const qualifier = dealt.find(player => player.id === withChips[0].id);
    const socket = srv.socket(qualifier.auth.token);
    try {
      await socket.opened;
      socket.send({ type: 'join_table', tableId: open.id, rejoin: true });
      const { finish } = await socket.next(m => m.type === 'tournament_finish', 3000);
      assert.equal(finish.id, qualifier.id);
      assert.equal(finish.finish, 'Qualified');
      assert.equal(finish.ticket, 'Satellite ticket');
    } finally { await socket.close(); }
    return { id, route, dealt, late };
  } finally {
    await Promise.all(shovers.map((s) => s.close()));
  }
}

test('a late entrant never dealt a hand gets the entry back when the satellite ends', async () => {
  const srv = await startServer();
  const db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    let ended = null;
    for (let attempt = 1; attempt <= ATTEMPTS && !ended; attempt += 1) ended = await lateEntrantOutlastsTheField(srv, db, 'undealt-entrant-' + attempt);
    assert.ok(ended, `None of ${ATTEMPTS} heads-up all-ins ended its satellite`);
    const { id, route, dealt, late } = ended;

    const ledger = db.prepare('SELECT kind,amount,currency FROM transactions WHERE tournament_id=? AND user_id=? ORDER BY id').all(id, late.id);
    assert.deepEqual(ledger.map((row) => ({ ...row })), [
      { kind: 'tourney_buyin', amount: -BUYIN, currency: 'PLAY' },
      { kind: 'tourney_refund', amount: BUYIN, currency: 'PLAY' },
    ], 'The undealt entrant is charged once and refunded once');
    assert.equal((await srv.get('/api/me', late.auth)).data.user.balance, late.balance, 'The wallet is back where it started');
    assert.equal(db.prepare("SELECT count(*) n FROM transactions WHERE tournament_id=? AND kind='tourney_refund'").get(id).n, 1,
      'Entrants who were dealt in are not refunded');

    assert.deepEqual({ ...db.prepare('SELECT status,entrants FROM tournaments WHERE id=?').get(id) }, { status: 'completed', entrants: dealt.length },
      'The field counts only the entrants who played');
    const detail = await srv.get(route, late.auth);
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.data.players.map((p) => p.id).sort(), dealt.map((p) => p.id).sort(), 'The results list the entrants who played');
    assert.equal(detail.data.players.filter((p) => p.finish === 'Qualified').length, 1);
  } finally {
    db.close();
    await srv.stop();
  }
});
