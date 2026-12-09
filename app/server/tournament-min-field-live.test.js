import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sleep, startServer } from './test-helpers.js';

// End-to-end: an event that may not deal its players in against bots never starts
// with fewer than two real players. A paid event below that minimum field is cancelled
// (a house event repeats tomorrow instead) and every entry comes back as a wallet refund.
// The field is also capped at the seats the room can deal: 6 seats x 24 flights.

let srv;
let admin;
const H = 3_600_000;

before(async () => {
  srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  admin = await srv.login('admin', 'admin123');
});

after(async () => { await srv.stop(); });

function withDb(fn) {
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  // The live server writes to the same file; wait for its lock instead of failing at once.
  db.exec('PRAGMA busy_timeout = 5000');
  try { return fn(db); } finally { db.close(); }
}

async function signup(login) {
  const res = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.token;
}

async function createHouseEvent(id, { buyin = 1000, fee = 100, gtd = 0, maxPlayers = 1000 } = {}) {
  const res = await srv.post('/api/admin/tournaments', {
    token: admin,
    body: { id, name: id, buyin, fee, gtd, start_at: new Date(Date.now() + 10 * H).toISOString(), status: 'registering', max_players: maxPlayers, starting_stack: 10000, blind_speed: 10, late_reg: 60, entrants: 0 },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
}

async function waitFor(id, pred) {
  for (let i = 0; i < 60; i += 1) {
    const t = (await srv.get(`/api/tournaments/${id}`)).data;
    if (pred(t)) return t;
    await sleep(100);
  }
  return (await srv.get(`/api/tournaments/${id}`)).data;
}

const refundsOf = (id) => withDb((db) => db.prepare("SELECT user_id, amount, reference FROM transactions WHERE tournament_id=? AND kind='tourney_refund'").all(id));

test('a paid house event with one registrant is refunded and repeats tomorrow instead of stalling', async () => {
  await createHouseEvent('solo-paid', { gtd: 500 });
  const token = await signup('solo_paid');
  const before = await srv.balance(token);
  const reg = await srv.post('/api/tournaments/solo-paid/register', { token });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  assert.equal(await srv.balance(token), before - 1100);
  const startAt = new Date(Date.now() - 1000).toISOString();
  srv.makeDue('solo-paid');

  const lobby = await waitFor('solo-paid', (t) => Date.parse(t.tournament.start_at) > Date.now());
  assert.equal(lobby.tournament.status, 'registering', 'the house event goes back on the schedule');
  assert.ok(Date.parse(lobby.tournament.start_at) - Date.parse(startAt) <= 24 * H + 5000, 'next daily start');
  assert.equal(lobby.players.length, 0, 'nobody was seated');
  assert.equal(await srv.balance(token), before, 'the entry is refunded');
  const refunds = refundsOf('solo-paid');
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].amount, 1100);
  assert.match(refunds[0].reference, /^withdraw:/);
  assert.equal(withDb((db) => db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get('solo-paid').n), 0);

  // The refund is not repeated on the next scheduler ticks.
  await sleep(400);
  assert.equal(refundsOf('solo-paid').length, 1);
  assert.equal(await srv.balance(token), before);
});

test('a private event that its lone registrant opens is cancelled and refunded', async () => {
  const token = await signup('solo_host');
  const created = await srv.post('/api/tournaments/host', {
    token,
    body: { economy: 'play_money', name: 'Solo host', buyin: 500, fee: 50, start_at: new Date(Date.now() + H).toISOString(), late_reg: 30 },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const id = created.data.id;
  const before = await srv.balance(token);
  const reg = await srv.post(`/api/tournaments/${encodeURIComponent(id)}/register`, { token });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  srv.makeDue(id);

  const play = await srv.post(`/api/tournaments/${encodeURIComponent(id)}/play`, { token });
  assert.equal(play.status, 400, JSON.stringify(play.data));
  const row = withDb((db) => db.prepare('SELECT status FROM tournaments WHERE id=?').get(id));
  assert.equal(row.status, 'cancelled');
  assert.equal(await srv.balance(token), before, 'the entry is refunded');
  assert.equal(refundsOf(id).length, 1);
});

test('registration stops at the seats the room can deal and never charges a refused player', async () => {
  await createHouseEvent('cap-full', { buyin: 100, fee: 0 });
  // 144 players already hold an entry: 6 seats x 24 flights.
  withDb((db) => {
    const user = db.prepare("INSERT INTO users (login,nick,password) VALUES (?,?,'x')");
    const reg = db.prepare('INSERT INTO tourney_regs (tournament_id,user_id) VALUES (?,?)');
    for (let i = 0; i < 144; i += 1) reg.run('cap-full', Number(user.run(`cap_${i}`, `cap_${i}`).lastInsertRowid));
  });
  const token = await signup('cap_late');
  const before = await srv.balance(token);
  const res = await srv.post('/api/tournaments/cap-full/register', { token });
  assert.equal(res.status, 400, JSON.stringify(res.data));
  assert.equal(res.data.error, 'Tournament is full');
  assert.equal(await srv.balance(token), before, 'a refused entry takes no money');
});

test('a registrant the room cannot seat at the start is refunded', async () => {
  await createHouseEvent('cap-start', { buyin: 100, fee: 0 });
  const token = await signup('cap_start');
  const before = await srv.balance(token);
  const reg = await srv.post('/api/tournaments/cap-start/register', { token });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  // Legacy data: 144 earlier entries fill every seat ahead of this player.
  withDb((db) => {
    const user = db.prepare("INSERT INTO users (login,nick,password) VALUES (?,?,'x')");
    const reg = db.prepare("INSERT INTO tourney_regs (tournament_id,user_id,created_at) VALUES (?,?,'2000-01-01 00:00:00')");
    for (let i = 0; i < 144; i += 1) reg.run('cap-start', Number(user.run(`early_${i}`, `early_${i}`).lastInsertRowid));
  });
  srv.makeDue('cap-start');
  await waitFor('cap-start', (t) => t.tournament.status === 'running');
  let balance = 0;
  for (let i = 0; i < 40; i += 1) {
    balance = await srv.balance(token);
    if (balance === before) break;
    await sleep(100);
  }
  assert.equal(balance, before, 'the unseated entry is refunded');
  assert.equal(refundsOf('cap-start').length, 1);
  // The live room pays out of its own pool: a refunded entry must leave it too.
  const live = (await srv.get('/api/admin/tournaments/live', { token: admin })).data.tournaments.items.find((r) => r.id === 'cap-start');
  assert.equal(live.prizePool, 0, 'the refunded buy-in is not left in the prize pool');
  assert.equal(live.entrants, 0, 'the refunded entry is not counted');
});

test('a late registrant the room cannot seat is told the event is full and keeps their money', async () => {
  await createHouseEvent('cap-late', { buyin: 100, fee: 0 });
  withDb((db) => {
    const user = db.prepare("INSERT INTO users (login,nick,password) VALUES (?,?,'x')");
    const reg = db.prepare('INSERT INTO tourney_regs (tournament_id,user_id) VALUES (?,?)');
    for (let i = 0; i < 144; i += 1) reg.run('cap-late', Number(user.run(`late_${i}`, `late_${i}`).lastInsertRowid));
  });
  srv.makeDue('cap-late');
  await waitFor('cap-late', (t) => t.tournament.status === 'running');
  // A bust has consumed one entry, but the busted seat is still at the table.
  withDb((db) => db.prepare("DELETE FROM tourney_regs WHERE rowid=(SELECT MIN(rowid) FROM tourney_regs WHERE tournament_id='cap-late')").run());
  const token = await signup('cap_late_join');
  const before = await srv.balance(token);
  const res = await srv.post('/api/tournaments/cap-late/register', { token });
  assert.equal(res.status, 400, JSON.stringify(res.data));
  assert.equal(res.data.error, 'Tournament is full');
  assert.equal(await srv.balance(token), before, 'the late entry is refunded');
  const live = (await srv.get('/api/admin/tournaments/live', { token: admin })).data.tournaments.items.find((r) => r.id === 'cap-late');
  assert.equal(live.prizePool, 0, 'the refunded late buy-in is not left in the prize pool');
});

test('admin event config accepts only 6, 8 or 9 seats per flight and persists edits', async () => {
  const id = 'configured-table-size';
  const save = table_size => srv.post('/api/admin/tournaments', { token: admin, body: { id, table_size, start_at: new Date(Date.now() + H).toISOString() } });
  assert.equal((await save(7)).status, 400);
  for (const size of [6, 8, 9]) {
    assert.equal((await save(size)).status, 200);
    assert.equal(withDb(db => db.prepare('SELECT table_size FROM tournaments WHERE id=?').get(id)).table_size, size);
  }
});

test("an organizer satellite whose entries cannot fund one seat is cancelled and refunded at its start", async () => {
  await createHouseEvent('thin-sat', { buyin: 100, fee: 10 });
  const ownerId = withDb((db) => db.prepare("SELECT id FROM users WHERE login='admin'").get().id);
  withDb((db) => db.prepare("UPDATE tournaments SET mode='SATELLITE', private=1, owner_id=?, target_buyin=1100 WHERE id='thin-sat'").run(ownerId));
  const invite = 'thin-sat-invite';
  withDb((db) => db.prepare('INSERT INTO tournament_invites(tournament_id, token) VALUES(?, ?)').run('thin-sat', invite));
  const tokens = [await signup('thin_a'), await signup('thin_b'), await signup('thin_c')];
  const before = await Promise.all(tokens.map((token) => srv.balance(token)));
  for (const token of tokens) {
    const reg = await srv.post('/api/tournaments/thin-sat/register', { token, body: { invite } });
    assert.equal(reg.status, 200, JSON.stringify(reg.data));
  }
  srv.makeDue('thin-sat');

  const status = () => withDb((db) => db.prepare("SELECT status FROM tournaments WHERE id='thin-sat'").get().status);
  for (let i = 0; i < 60 && status() === 'registering'; i += 1) await sleep(100);
  assert.equal(status(), 'cancelled', 'three entries of 100 cannot fund an 1,100 seat');
  assert.deepEqual(await Promise.all(tokens.map((token) => srv.balance(token))), before, 'every entry is refunded');
  assert.equal(refundsOf('thin-sat').length, 3);
});
