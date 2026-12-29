// SPDX-License-Identifier: AGPL-3.0-only
// What an administrator can find, what every change leaves behind, and what is refused.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { rmSync } from 'node:fs';
import { startServer, writeFixture, openFixtureDb } from './test-helpers.js';

let srv, admin, one, two;
const post = (path, body, token = admin) => srv.post(path, { token, body });
const get = (path, token = admin) => srv.get(path, { token });
const register = async (login) => (await srv.post('/api/auth/register', { body: { login, nick: `Nick ${login}`, password: 'secret12' } })).data;
const audit = (action) => {
  const db = openFixtureDb(srv.dataDir);
  try { return db.prepare('SELECT actor, detail FROM audit_log WHERE action = ? ORDER BY id DESC').all(action); } finally { db.close(); }
};
const insertHand = (db, { id, players, tournament = null, table = 'zz-table', pot = 300, at = '2026-12-10 10:00:00', actions = '[]' }) => db
  .prepare('INSERT INTO hands (hand_no,table_id,table_name,game,players,board,pot,result,hand_id,tournament_id,created_at,actions,meta) VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?)')
  .run(table, `Name ${table}`, 'holdem', JSON.stringify(players), 'As Kd 2c', pot, '{"reason":"showdown"}', id, tournament, at, actions, '{"posting":1}');

before(async () => {
  srv = await startServer();
  admin = await srv.login('admin', 'admin123');
  one = await register('zz_one'); two = await register('zz_two');
  const seat = (user, win = 0) => ({ id: user.user.id, nick: user.user.nick, cards: ['Ah', 'Ad'], isBot: false, win });
  writeFixture(srv.dataDir, (db) => {
    insertHand(db, { id: 'ZZ-1', players: [seat(one, 300), seat(two)], actions: '[{"nick":"a","action":"call","amount":5}]' });
    insertHand(db, { id: 'ZZ-2', players: [seat(one), { id: 9_000_001, nick: 'Bot', isBot: true }], tournament: 'zz-event', table: 'zz-final', pot: 9000, at: '2026-12-11 23:59:59' });
    insertHand(db, { id: 'ZZ-3', players: [seat(two)], at: '2026-12-12 00:00:00' });
    db.prepare("INSERT INTO tournaments (id,name,buyin,start_at,status) VALUES ('zz-event','Played event',1000,'2026-12-01T10:00:00.000Z','completed')").run();
    db.prepare("INSERT INTO tournaments (id,name,buyin,start_at,status) VALUES ('zz-unused','Unused event',1000,'2026-12-01T10:00:00.000Z','completed')").run();
  });
});
after(async () => { await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); });

const found = async (query) => (await get(`/api/admin/hands?${query}`)).data.hands.map((hand) => hand.hand_id).filter((id) => id.startsWith('ZZ-'));

test('hands are found by player, table, tournament, day and pot, and filters combine', async () => {
  assert.deepEqual(await found(`player=${one.user.id}`), ['ZZ-2', 'ZZ-1']);
  assert.deepEqual(await found('player=zz_two'), ['ZZ-3', 'ZZ-1']);
  assert.deepEqual(await found('tournament=zz-event'), ['ZZ-2']);
  assert.deepEqual(await found('table=zz-table'), ['ZZ-3', 'ZZ-1']);
  assert.deepEqual(await found('from=2026-12-11&to=2026-12-11'), ['ZZ-2']);
  assert.deepEqual(await found(`player=${one.user.id}&minPot=9000`), ['ZZ-2']);
  assert.deepEqual(await found('player=nobody-here'), []);
  assert.deepEqual(await found('player=9000001'), [], 'bots are not indexed as people');
});

test('the hand list pages, shows no private cards and refuses filters it does not understand', async () => {
  const first = (await get(`/api/admin/hands?player=${one.user.id}&limit=1`)).data;
  assert.equal(first.hasMore, true);
  const second = (await get(`/api/admin/hands?player=${one.user.id}&limit=1&before=${first.hands[0].id}`)).data;
  assert.deepEqual([first.hands[0].hand_id, second.hands[0].hand_id, second.hasMore], ['ZZ-2', 'ZZ-1', false]);
  assert.ok(!JSON.stringify(first.hands).includes('Ad'));
  for (const query of ['minPot=abc', 'from=yesterday', 'to=2026-13-40', 'before=-1', `player=${'x'.repeat(200)}`]) assert.equal((await get(`/api/admin/hands?${query}`)).status, 400, query);
  assert.equal((await get('/api/admin/hands', one.token)).status, 403);
  assert.equal((await srv.get('/api/admin/hands')).status, 401);
});

test('an opened hand arrives with its actions as a list, and opening it is recorded once', async () => {
  const { hand } = (await get('/api/admin/hands/ZZ-1')).data;
  assert.deepEqual(hand.actions, [{ nick: 'a', action: 'call', amount: 5 }]);
  assert.deepEqual(hand.meta, { posting: 1 });
  await get('/api/admin/hands/ZZ-1');
  assert.deepEqual(audit('view_hand').filter((row) => row.detail === 'ZZ-1').map((row) => row.actor), ['admin']);
});

test('opening a player and every export leave a record', async () => {
  await get(`/api/admin/users/${one.user.id}/details`);
  await get('/api/admin/export/users'); await get('/api/admin/export/users'); await get('/api/admin/transactions?format=csv');
  assert.deepEqual(audit('view_player').map((row) => row.detail), [`user ${one.user.id}`]);
  await get('/api/admin/audit?format=csv');
  assert.deepEqual(audit('export').map((row) => row.detail), ['audit log', 'transactions', 'users', 'users']);
});

test('audit rows cannot be changed or removed', () => {
  const db = openFixtureDb(srv.dataDir);
  try {
    assert.throws(() => db.exec('DELETE FROM audit_log'), /cannot be deleted/);
    assert.throws(() => db.exec("UPDATE audit_log SET actor='someone else'"), /cannot be changed/);
  } finally { db.close(); }
});

test('a played tournament is archived with its history; an unused one is deleted', async () => {
  assert.equal((await post('/api/admin/tournaments', { id: 'zz-event', delete: true })).data.archived, true);
  assert.equal((await get('/api/admin/tournaments/zz-event/audit')).data.paging.total, 1);
  assert.equal((await post('/api/admin/tournaments', { id: 'zz-unused', delete: true })).data.archived, false);
  assert.equal((await get('/api/admin/tournaments/zz-unused/audit')).status, 404);
  assert.deepEqual([audit('archive_tournament').length, audit('delete_tournament').length], [1, 1]);
});

test('an event its host deleted after registrations leaves the host list but keeps its record', async () => {
  writeFixture(srv.dataDir, (db) => {
    db.prepare("INSERT INTO tournaments (id,name,buyin,start_at,status,private,owner_id,play_money) VALUES ('zz-host','Host event',100,'2030-01-01T10:00:00.000Z','registering',1,?,1)").run(two.user.id);
    db.prepare("INSERT INTO transactions (user_id,kind,currency,amount,balance_after,memo,tournament_id) VALUES (?,'tourney_buyin','PLAY',-100,0,'zz','zz-host')").run(one.user.id);
  });
  const mine = async () => (await get('/api/tournaments/host', two.token)).data.tournaments.map((row) => row.id);
  assert.deepEqual(await mine(), ['zz-host']);
  assert.equal((await srv.del('/api/tournaments/host/zz-host', { token: two.token })).status, 200);
  assert.deepEqual(await mine(), []);
  assert.equal((await get('/api/admin/tournaments/zz-host/audit')).status, 200);
});

test('table changes record old and new values, and a deleted table is kept in the audit row', async () => {
  const table = { name: 'ZZ Table', game: 'holdem', sb: 100, bb: 200, min_buyin: 4000, max_buyin: 20000, seats: 6 };
  const { id } = (await post('/api/admin/tables', table)).data;
  await post('/api/admin/tables', { ...table, id, sb: 200, bb: 400 });
  const changes = audit('save_table').map((row) => JSON.parse(row.detail)).find((row) => row.id === id && !row.created).changes;
  assert.deepEqual([changes.sb, changes.bb], [{ from: 100, to: 200 }, { from: 200, to: 400 }]);
  await post('/api/admin/tables', { id, delete: true });
  assert.equal(JSON.parse(audit('delete_table')[0].detail).deleted.bb, 400);
});

test('a ban and its removal need a reason, which is recorded', async () => {
  const path = `/api/admin/users/${two.user.id}`;
  assert.equal((await post(path, { action: 'ban' })).status, 400);
  assert.equal((await post(path, { action: 'ban', reason: 'Chip dumping' })).status, 200);
  assert.equal(audit('ban')[0].detail, `user ${two.user.id} (changed): Chip dumping`);
  assert.equal((await post(path, { action: 'unban' })).status, 400);
  assert.equal((await post(path, { action: 'unban', reason: 'Appeal accepted' })).status, 200);
});

test('a player edit records what each field was before', async () => {
  await post(`/api/admin/users/${one.user.id}`, { action: 'set', email: 'new@example.test' });
  assert.deepEqual(JSON.parse(audit('set')[0].detail), { userId: one.user.id, changes: { email: { from: '', to: 'new@example.test' } } });
});

test('missions and banners refuse values that cannot be meant, and accept ordinary ones', async () => {
  const mission = { title: 'Play ten', goal: 10, reward: 500, reward_kind: 'PLAY' };
  for (const wrong of [{ reward: -500 }, { reward: 1e15 }, { reward: 1.5 }, { goal: -3 }, { goal: 0 }, { reward_kind: 'BANANA' }, { title: 'x'.repeat(81) }])
    assert.equal((await post('/api/admin/missions', { ...mission, ...wrong })).status, 400, JSON.stringify(wrong));
  assert.equal((await post('/api/admin/missions', mission)).status, 200);
  const banner = { slot: 'home', title: 'ZZ', image: '/assets/chrome/promo.png', link: '/promotions?x=1' };
  for (const wrong of [{ link: 'javascript:alert(1)' }, { link: '//evil.example' }, { link: '/\\evil.example' }, { image: 'https://tracker.example/x.png' }, { slot: 'nowhere' }])
    assert.equal((await post('/api/admin/banners', { ...banner, ...wrong })).status, 400, JSON.stringify(wrong));
  const { id } = (await post('/api/admin/banners', banner)).data;
  assert.equal((await post('/api/admin/banners', { ...banner, id, title: 'ZZ2' })).status, 200);
  assert.deepEqual(JSON.parse(audit('save_banner')[0].detail).changes, { title: { from: 'ZZ', to: 'ZZ2' } });
});

test('an administrator removed while the request body arrives can no longer act', async () => {
  const second = await register('zz_admin2');
  for (const [path, body] of [[`/api/admin/users/${one.user.id}/tickets`, { action: 'grant', kind: 'value', value: 1000, reason: 'late' }],
    ['/api/admin/missions', { title: 'Late', goal: 1, reward: 1, reward_kind: 'PLAY' }]]) {
    await post(`/api/admin/users/${second.user.id}`, { action: 'set_admin', admin: true });
    const data = JSON.stringify(body);
    const status = await new Promise((resolve, reject) => {
      const req = http.request({ port: srv.port, host: '127.0.0.1', path, method: 'POST', headers: { authorization: `Bearer ${second.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } },
        (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject); req.write(data.slice(0, 5));
      setTimeout(() => post(`/api/admin/users/${second.user.id}`, { action: 'set_admin', admin: false }).then(() => req.end(data.slice(5)), reject), 200);
    });
    assert.equal(status, 403, path);
  }
});
