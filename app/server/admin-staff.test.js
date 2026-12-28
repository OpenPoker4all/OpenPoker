// Staff accounts: a Support member can help players but cannot reach money, games, settings or roles.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, openFixtureDb } from './test-helpers.js';
import { staffDossier, staffMayCall, staffMayAct } from './admin-staff.js';

let srv, db, owner, staff, player;
const guest = async () => (await srv.post('/api/auth/guest', { body: {} })).data;
test.before(async () => {
  srv = await startServer();
  db = openFixtureDb(srv.dataDir);
  owner = await srv.login('admin', 'admin123');
  staff = await guest(); player = await guest();
  const made = await srv.post(`/api/admin/users/${staff.user.id}`, { token: owner, body: { action: 'set_staff', role: 'support' } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
});
test.after(async () => { db?.close(); await srv?.stop(); });

const as = (token) => ({
  get: (p) => srv.get(`/api/admin/${p}`, { token }),
  act: (id, body) => srv.post(`/api/admin/users/${id}`, { token, body }),
  post: (p, body) => srv.post(`/api/admin/${p}`, { token, body }),
});

test('a Support member reads the pages they work in', async () => {
  const me = (await srv.get('/api/me', { token: staff.token })).data.user;
  assert.equal(me.staff_role, 'support');
  assert.equal(me.is_admin, false, 'an older build after a rollback treats them as a player');
  for (const p of ['attention', 'users', `users/${player.user.id}/details`, 'support', 'reports', 'chat']) {
    assert.equal((await as(staff.token).get(p)).status, 200, p);
  }
});

test('a Support member can mute, sign out and message a player', async () => {
  for (const action of ['mute', 'unmute', 'revoke_sessions', 'kick_tables']) {
    const target = action === 'revoke_sessions' ? await guest() : player;
    assert.equal((await as(staff.token).act(target.user.id, { action })).status, 200, action);
  }
  assert.equal((await as(staff.token).post(`users/${player.user.id}/message`, { message: 'Hello there' })).status, 200);
});

test('everything else is refused for Support', async () => {
  const s = as(staff.token);
  for (const p of ['stats', 'platform', 'settings', 'transactions', 'audit', 'tables', 'tournaments', 'backups', 'backup', 'export/users',
    'marketplace', 'marketplace/commerce', 'nervixpay/overview', 'casino/overview', 'organizers', 'creators', 'banners', 'missions', 'stuck-flows', 'sunday-crown']) {
    assert.equal((await s.get(p)).status, 403, p);
  }
  for (const [p, body] of [['settings', { rake_percent: 1 }], ['jackpot', { amount: 5, reason: 'abc' }], ['chat', { message: 'x' }],
    ['tables', { id: 'x', delete: true }], ['tournaments', { id: 'x', delete: true }], [`users/${player.user.id}/tickets`, { action: 'grant' }],
    ['backups', {}], ['restore', {}], ['organizers', {}]]) {
    assert.equal((await s.post(p, body)).status, 403, p);
  }
  for (const body of [{ action: 'credit', amount: 100, reason: 'gift' }, { action: 'set', balance: 1 }, { action: 'ban' }, { action: 'delete' },
    { action: 'resetpw', password: 'hacked1' }, { action: 'set_admin', admin: true }, { action: 'set_staff', role: 'support' }]) {
    assert.equal((await s.act(player.user.id, body)).status, 403, body.action);
    assert.equal((await s.act(staff.user.id, body)).status, 403, `${body.action} on self`);
  }
});

test('Support cannot act on an admin or another staff member', async () => {
  const admin = db.prepare("SELECT id FROM users WHERE login='admin'").get().id;
  for (const id of [admin, staff.user.id]) {
    assert.equal((await as(staff.token).act(id, { action: 'revoke_sessions' })).status, 403);
    assert.equal((await as(staff.token).act(id, { action: 'mute' })).status, 403);
  }
});

test('roles are validated, audited, cleared by promotion or deletion, and end at once', async () => {
  const other = await guest();
  const o = as(owner);
  assert.equal((await o.act(other.user.id, { action: 'set_staff', role: 'boss' })).status, 400);
  const admin = db.prepare("SELECT id FROM users WHERE login='admin'").get().id;
  assert.equal((await o.act(admin, { action: 'set_staff', role: 'support' })).status, 409);
  assert.equal((await o.act(other.user.id, { action: 'set_staff', role: 'support' })).status, 200);
  assert.ok((await o.get('users?status=staff')).data.users.some((u) => u.id === other.user.id && u.staff_role === 'support'));
  assert.equal((await as(other.token).get('support')).status, 200);
  assert.equal((await o.act(other.user.id, { action: 'set_staff', role: null })).status, 200);
  assert.equal((await as(other.token).get('support')).status, 403);
  assert.deepEqual(db.prepare("SELECT action FROM audit_log WHERE action IN ('grant_staff','revoke_staff') ORDER BY id DESC LIMIT 2").all().map((r) => r.action), ['revoke_staff', 'grant_staff']);
  await o.act(other.user.id, { action: 'set_staff', role: 'support' });
  await o.act(other.user.id, { action: 'set_admin', admin: true });
  await o.act(other.user.id, { action: 'set_admin', admin: false });
  assert.equal((await as(other.token).get('support')).status, 403, 'a revoked admin does not fall back to a staff role');
  await o.act(other.user.id, { action: 'set_staff', role: 'support' });
  await o.act(other.user.id, { action: 'delete' });
  assert.equal(db.prepare('SELECT staff_role FROM users WHERE id=?').get(other.user.id).staff_role, null);
});

test('the permission check denies by default', () => {
  for (const path of ['/api/admin/new-thing', '/api/admin/support/1/extra', '/api/admin/users/1/', '/api/admin/Support', '/api/admin/users/1%2fdetails']) {
    assert.equal(staffMayCall('support', 'GET', path), false, path);
  }
  assert.equal(staffMayCall('unknown', 'GET', '/api/admin/support'), false);
  assert.equal(staffMayCall('constructor', 'GET', '/api/admin/support'), false);
  assert.equal(staffMayCall('support', 'DELETE', '/api/admin/support'), false);
  assert.equal(staffMayAct({ staff_role: 'support' }, undefined, {}), false);
});

test('Support cannot close reports about themselves, staff or admins', async () => {
  const admin = db.prepare("SELECT id FROM users WHERE login='admin'").get().id;
  const report = (target) => Number(db.prepare("INSERT INTO reports (reporter_id,target_id,reason,status) VALUES (?,?,'chat','open')").run(player.user.id, target).lastInsertRowid);
  for (const target of [staff.user.id, admin]) {
    const id = report(target);
    assert.equal((await as(staff.token).post(`reports/${id}`, { action: 'dismiss' })).status, 403);
    assert.equal(db.prepare('SELECT status FROM reports WHERE id=?').get(id).status, 'open');
  }
  assert.equal((await as(staff.token).post(`reports/${report(player.user.id)}`, { action: 'dismiss' })).status, 200);
});

test('Support deletes chat lines from players only', async () => {
  const line = (id) => Number(db.prepare("INSERT INTO chat_messages (user_id,nick,channel,message) VALUES (?,'n','lobby','hi')").run(id).lastInsertRowid);
  const admin = db.prepare("SELECT id FROM users WHERE login='admin'").get().id;
  for (const author of [admin, staff.user.id]) assert.equal((await as(staff.token).post(`chat/${line(author)}/delete`, {})).status, 403);
  assert.equal((await as(staff.token).post(`chat/${line(player.user.id)}/delete`, {})).status, 200);
  assert.equal((await as(owner).post(`chat/${line(staff.user.id)}/delete`, {})).status, 200);
});

test('a muted Support member cannot message players', async () => {
  await as(owner).act(staff.user.id, { action: 'mute' });
  assert.equal((await as(staff.token).post(`users/${player.user.id}/message`, { message: 'Hello again' })).status, 403);
  await as(owner).act(staff.user.id, { action: 'unmute' });
});

test('Support sees a hand without any private cards', async () => {
  const players = [{ id: player.user.id, seat: 0, nick: 'A', stack: 100, cards: ['As', 'Kd'] }];
  db.prepare(`INSERT INTO hands (hand_id,hand_no,table_id,table_name,game,players,board,pot,result,hero_cards,actions,meta)
    VALUES ('staff-hand',1,'t','T','holdem',?,'2c 3c 4c',50,?,'As Kd','[{"type":"show","cards":["As","Kd"]}]','{"deck":["As","Kd"]}')`)
    .run(JSON.stringify(players), JSON.stringify({ winners: [{ seat: 0, cards: ['As', 'Kd'] }] }));
  const seen = await as(staff.token).get('hands/staff-hand');
  assert.equal(seen.status, 200);
  assert.equal(seen.data.hand.players[0].nick, 'A');
  assert.doesNotMatch(JSON.stringify(seen.data), /As|Kd/);
  assert.deepEqual((await as(owner).get('hands/staff-hand')).data.hand.players, players);
  const dossier = `users/${player.user.id}/details`;
  const recent = (await as(staff.token).get(dossier)).data.recentHands;
  assert.deepEqual([recent[0].hand_id, recent[0].pot], ['staff-hand', 50]);
  assert.doesNotMatch(JSON.stringify(recent), /As|Kd/);
  assert.match((await as(owner).get(dossier)).data.recentHands[0].result, /Kd/, 'administrators still see the result');
});

test('a role taken away while a request is arriving stops that request', async () => {
  const other = await guest();
  await as(owner).act(other.user.id, { action: 'set_staff', role: 'support' });
  const request = http.request(`${srv.base}/api/admin/users/${player.user.id}`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${other.token}`, origin: srv.base },
  });
  const answer = new Promise((resolve, reject) => { request.on('response', (res) => { res.resume(); resolve(res.statusCode); }); request.on('error', reject); });
  request.write('{"action":');
  await new Promise((resolve) => setTimeout(resolve, 200));
  await as(owner).act(other.user.id, { action: 'set_staff', role: null });
  request.end('"mute"}');
  assert.equal(await answer, 403);
  assert.equal(db.prepare('SELECT chat_muted FROM users WHERE id=?').get(player.user.id).chat_muted, 0);
});

test('a player\'s details reach Support without payout details or codes', () => {
  const seen = staffDossier({
    user: { id: 1 }, recentHands: [], buybacks: [{ id: 'b', state: 'paid', payment_details: 'PRIVATE', report_details: 'PRIVATE' }],
    clubCoupons: [{ code: 'PRIVATE', remaining_cents: 5 }], nervixPayConnection: { status: 'pending', userCode: 'PRIVATE', verificationUri: 'PRIVATE' },
    clubEntryOrders: [{ payment_link_id: 'PRIVATE', merchant_id: 'PRIVATE', reference: 'PRIVATE', idempotency_key: 'PRIVATE' }],
  }, { staff_role: 'support' });
  assert.doesNotMatch(JSON.stringify(seen), /PRIVATE/);
  assert.deepEqual([seen.user.id, seen.buybacks[0].state, seen.clubCoupons[0].remaining_cents, seen.nervixPayConnection.status], [1, 'paid', 5, 'pending']);
  assert.equal(staffDossier({ recentHands: [], buybacks: [], clubCoupons: [], nervixPayConnection: null }, { staff_role: 'support' }).nervixPayConnection, null);
});
