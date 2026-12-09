import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { payoutTable } from './tournament.js';
import { startServer } from './test-helpers.js';

const PASSWORD = 'secret12';

async function signUp(srv, nick) {
  const response = await srv.post('/api/auth/register', { body: { login: nick, nick, password: PASSWORD } });
  return response.data.token;
}

/**
 * Create and fill a late-reg event, then restart it as running with the last
 * `busted` registrants already out (most recent bust = best place).
 */
async function runningEvent({ id, field, busted, bots = 0, reloadPool = 0, rules = {} }) {
  let srv = await startServer();
  const { dataDir } = srv;
  const admin = await srv.login('admin', 'admin123');
  const route = '/api/tournaments/' + id;
  const created = await srv.post('/api/admin/tournaments', { token: admin, body: {
    id, buyin: 100, fee: 10, start_at: new Date(Date.now() + 3600000).toISOString(),
    starting_stack: 1000, late_reg: 60, ...rules,
  } });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const players = Array.from({ length: bots }, (_, i) => ({ id: 'bot-' + i, nick: 'Bot ' + i, isBot: true, seat: i, stack: 1000 }));
  for (let i = bots; i < field; i++) {
    const nick = id.slice(0, 6) + '_' + i;
    const token = await signUp(srv, nick);
    assert.equal((await srv.post(route + '/register', { token })).status, 200);
    players.push({ id: (await srv.get('/api/me', { token })).data.user.id, nick, seat: i, stack: 1000 });
  }
  await srv.stop();
  const tableId = 'tourney-' + id;
  const out = players.slice(field - busted);
  const alive = players.slice(0, field - busted);
  const db = new DatabaseSync(join(dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    db.prepare("UPDATE tournaments SET status='running', start_at=?, reload_pool=? WHERE id=?").run(new Date().toISOString(), reloadPool, id);
    const drop = db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?');
    for (const p of out) drop.run(id, p.id);
    const finished = out.map((p, i) => ({ ...p, place: field - i, payout: 0, tableId }));
    const state = { version: 1, level: 2, levelStartedAt: Date.now(), entrants: field, finished,
      flights: [{ id: tableId, index: 1, players: alive }] };
    db.prepare('INSERT INTO tourney_state(tournament_id,state) VALUES(?,?)').run(id, JSON.stringify(state));
  } finally {
    db.close();
  }
  srv = await startServer({ dataDir, env: bots ? { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } : {} });
  return { srv, route };
}

test('a bust frees a seat: capacity counts seated players, not entries', async () => {
  const { srv, route } = await runningEvent({ id: 'cap-seats', field: 4, busted: 1,
    rules: { max_players: 4, reentry_max: 1 } });
  try {
    assert.equal((await srv.get(route)).data.lateReg.open, true, 'a seat is available');
    const late = await srv.post(route + '/register', { token: await signUp(srv, 'cap_late') });
    assert.equal(late.status, 200, JSON.stringify(late.data));
    const lobby = (await srv.get(route)).data;
    assert.equal(lobby.tournament.entrants, 5);
    assert.equal(lobby.lateReg.open, false);
    const full = await srv.post(route + '/register', { token: await signUp(srv, 'cap_full') });
    assert.equal(full.status, 400);
    assert.match(full.data.error, /full/i);
  } finally {
    await srv.stop();
  }
});

test('late registration closes once the remaining field fits the paid places', async () => {
  // 7 entrants pay 3 places; a satellite's payout table has a single seat,
  // so only paidPlaces(entrants) catches that 3 left is already in the money.
  const { srv, route } = await runningEvent({ id: 'itm-close', field: 7, busted: 4,
    rules: { mode: 'SATELLITE' } });
  try {
    const late = await srv.post(route + '/register', { token: await signUp(srv, 'itm_late') });
    assert.equal(late.status, 400, JSON.stringify(late.data));
    assert.match(late.data.error, /in the money/i);
  } finally {
    await srv.stop();
  }
});

test('reaching the money closes registration and preserves the guarantee', async () => {
  const { srv, route } = await runningEvent({ id: 'itm-gtd', field: 7, busted: 4, rules: { gtd: 10000 } });
  try {
    assert.equal((await srv.get(route)).data.prizePool, 10000);
    const late = await srv.post(route + '/register', { token: await signUp(srv, 'gtd_late') });
    assert.equal(late.status, 400, JSON.stringify(late.data));
    assert.match(late.data.error, /in the money/i);
    assert.equal((await srv.get(route)).data.prizePool, 10000);
  } finally {
    await srv.stop();
  }
});

async function leaveTable(srv, nick, tableId) {
  const sock = srv.socket(await srv.login(nick, PASSWORD));
  await sock.opened;
  sock.send({ type: 'join_table', tableId });
  await sock.nextType('joined');
  sock.send({ type: 'leave_table', tableId });
  sock.ws.close();
  await new Promise(resolve => sock.ws.once('close', resolve));
}

async function waitFor(check, timeoutMs = 8000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await check()) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return false;
}

test('a provisional event keeps the prize of a player who leaves in the money', async () => {
  // 9 entrants pay 3 places; 6 are out, so leaving now still finishes in the money.
  const { srv, route } = await runningEvent({ id: 'itm-leave', field: 9, busted: 6, rules: { reentry_max: 1 } });
  try {
    const { payouts } = (await srv.get(route)).data;
    await leaveTable(srv, 'itm-le_2', 'tourney-itm-leave');
    await leaveTable(srv, 'itm-le_1', 'tourney-itm-leave');
    const done = await waitFor(async () => (await srv.get(route)).data.tournament?.status === 'completed');
    assert.ok(done, 'the event crowns the last player and completes');
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const prizes = db.prepare(`SELECT u.nick, t.kind, t.amount FROM transactions t JOIN users u ON u.id=t.user_id
        WHERE t.tournament_id='itm-leave' AND t.kind IN ('tourney_payout','tourney_win')`).all();
      assert.deepEqual(prizes.filter(row => row.amount > 0).sort((a, b) => b.amount - a.amount)
        .map(row => [row.nick, row.kind, row.amount]), payouts.map(({ place, amount }) =>
          ['itm-le_' + (place - 1), place === 1 ? 'tourney_win' : 'tourney_payout', amount]));
    } finally {
      db.close();
    }
  } finally {
    await srv.stop();
  }
});

test('closing a reload house event pays ranked humans when only bots remain', async () => {
  const id = 'house-reload';
  const { srv, route } = await runningEvent({ id, field: 7, bots: 2, busted: 5, reloadPool: 1000,
    rules: { buyin: 0, fee: 0, addon_chips: 1000, addon_fee: 100, rebuy_until_level: 1 } });
  try {
    assert.ok(await waitFor(async () => (await srv.get(route)).data.tournament.status !== 'running'));
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const prizes = db.prepare(`SELECT u.nick, t.amount FROM transactions t JOIN users u ON u.id=t.user_id
        WHERE t.tournament_id=? AND t.kind IN ('tourney_payout','tourney_win') AND t.amount>0`).all(id);
      assert.deepEqual(prizes.map(p => [p.nick, p.amount]), [['house-_6', payoutTable(7, 1000)[2].amount]]);
    } finally { db.close(); }
  } finally { await srv.stop(); }
});
