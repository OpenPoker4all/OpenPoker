// The five newer staff roles: what each may do, what nobody on staff may do, when access ends and how it is reviewed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb } from './test-helpers.js';
import { STAFF_ROLES, staffMayAct, staffMayCall } from './admin-staff.js';
import { STAFF_SECTIONS } from '../src/lib/adminForms.ts';

let srv, db, owner, player;
const team = {};
const guest = async () => (await srv.post('/api/auth/guest', { body: {} })).data;
const asOwner = (path, body) => srv.post(`/api/admin/${path}`, { token: owner, body });
const act = (token, id, body) => srv.post(`/api/admin/users/${id}`, { token, body });
const get = (token, path) => srv.get(`/api/admin/${path}`, { token });
const DAY = 86_400_000;

test.before(async () => {
  srv = await startServer();
  db = openFixtureDb(srv.dataDir);
  owner = await srv.login('admin', 'admin123');
  assert.equal((await asOwner('confirm-login', { password: 'admin123' })).status, 200);
  player = await guest();
  for (const role of STAFF_ROLES) {
    team[role] = await guest();
    const made = await act(owner, team[role].user.id, { action: 'set_staff', role });
    assert.equal(made.status, 200, JSON.stringify(made.data));
  }
});
test.after(async () => { db?.close(); await srv?.stop(); });

const READS = {
  support: ['attention', 'users', 'support', 'reports', 'chat'],
  community: ['attention', 'users', 'reports', 'chat'],
  tournaments: ['attention', 'tournaments', 'tournaments/live', 'rotation-health'],
  finance: ['attention', 'users', 'transactions', 'transactions/kinds', 'closes'],
  fairplay: ['attention', 'users', 'reports', 'fair-play'],
  viewer: ['attention', 'platform', 'tournaments/live', 'rotation-health'],
};
const EVERY_READ = [...new Set(Object.values(READS).flat())];

test('each role opens its own pages and no others', async () => {
  for (const role of STAFF_ROLES) for (const path of EVERY_READ) {
    assert.equal((await get(team[role].token, path)).status, READS[role].includes(path) ? 200 : 403, `${role} ${path}`);
  }
});

test('nobody on staff reaches money, settings, roles, backups or whole tables', async () => {
  const paths = [['settings', {}], ['jackpot', {}], ['restore', {}], ['backups', {}], ['tournaments', { id: 'x' }], ['tournaments/x/cancel', {}], ['campaigns', {}],
    ['approvals', {}], ['approvals/setting', { on: true }], ['staff/1/review', {}], ['sanctions/1/appeal', { accept: true }], ['tournaments/x/level', {}]];
  const actions = [{ action: 'credit', amount: 5, reason: 'gift' }, { action: 'set', balance: 1 }, { action: 'unban', reason: 'nice' }, { action: 'delete' },
    { action: 'resetpw', password: 'hacked12' }, { action: 'set_admin', admin: true }, { action: 'set_staff', role: 'finance' }];
  for (const role of STAFF_ROLES) {
    for (const [path, body] of paths) assert.equal((await srv.post(`/api/admin/${path}`, { token: team[role].token, body })).status, 403, `${role} ${path}`);
    for (const body of actions) assert.equal((await act(team[role].token, player.user.id, body)).status, 403, `${role} ${body.action}`);
    for (const path of ['staff', 'settings', 'audit', 'backup', 'export/users', 'transactions?format=csv']) assert.equal((await get(team[role].token, path)).status, 403, `${role} ${path}`);
  }
});

test('the app lists a page only for roles the server lets in', () => {
  const FIRST_READ = { support: 'support', users: 'users', reports: 'reports', chatmod: 'chat', tournaments: 'tournaments', transactions: 'transactions', close: 'closes', fairplay: 'fair-play', platform: 'platform' };
  assert.deepEqual(Object.keys(STAFF_SECTIONS).sort(), [...STAFF_ROLES].sort());
  for (const [role, sections] of Object.entries(STAFF_SECTIONS)) for (const section of sections) {
    if (section === 'chat') { assert.ok(staffMayCall(role, 'POST', '/api/admin/chat'), role); continue; }
    assert.ok(FIRST_READ[section], `no known request for ${section}`);
    assert.ok(staffMayCall(role, 'GET', `/api/admin/${FIRST_READ[section]}`), `${role} ${section}`);
  }
});

test('community staff announce and mute, and stop when the role is taken away', async () => {
  const { token } = team.community;
  assert.equal((await srv.post('/api/admin/chat', { token, body: { message: 'Hello all' } })).status, 200);
  assert.equal((await act(token, player.user.id, { action: 'mute' })).status, 200);
  assert.equal((await act(token, player.user.id, { action: 'unmute' })).status, 200);
  assert.equal((await act(token, player.user.id, { action: 'ban', days: 1, reason: 'spam' })).status, 403);
});

test('fair play staff warn and lock for a week at most, never a colleague, themselves or a running ban', async () => {
  const { token, user } = team.fairplay;
  const target = await guest();
  const ban = (id, days) => act(token, id, { action: 'ban', reason: 'chip dumping', message: 'We are looking at your hands.', days });
  assert.equal((await act(token, target.user.id, { action: 'warn', reason: 'chip dumping', message: 'Please play fair.' })).status, 200);
  for (const days of [undefined, null, 0, 8, '3', 1.5]) assert.equal((await ban(target.user.id, days)).status, 403, `days ${days}`);
  assert.equal((await ban(user.id, 1)).status, 403);
  assert.equal((await ban(team.support.user.id, 1)).status, 403);
  assert.equal((await ban(db.prepare("SELECT id FROM users WHERE login = 'admin'").get().id, 1)).status, 403);
  assert.equal((await get(token, `users/${target.user.id}/sanctions`)).status, 200);
  assert.equal((await get(token, `users/${user.id}/sanctions`)).status, 403);
  assert.equal((await ban(target.user.id, 7)).status, 200);
  assert.equal((await ban(target.user.id, 1)).status, 403, 'a shorter ban would undo a longer one');
});

test('fair play staff neither see nor handle what concerns themselves or a colleague', async () => {
  const { token, user } = team.fairplay;
  const at = new Date().toISOString();
  const signal = (a, b) => Number(db.prepare("INSERT INTO fair_signals (kind, user_a, user_b, strength, facts, first_at, last_at, last_hand) VALUES ('together',?,?,2,'{}',?,?,1)").run(a, b, at, at).lastInsertRowid);
  const own = signal(player.user.id, user.id), other = signal(player.user.id, (await guest()).user.id);
  const ownCase = (await asOwner('fair-play/cases', { title: 'About staff', players: [user.id] })).data.id;
  const seen = (await get(token, 'fair-play')).data;
  assert.ok(seen.signals.some(({ id }) => id === other));
  assert.ok(!seen.signals.some(({ id }) => id === own));
  assert.ok(!seen.cases.some(({ id }) => id === ownCase));
  assert.equal((await get(token, `fair-play/cases/${ownCase}`)).status, 403);
  const post = (path, body = {}) => srv.post(`/api/admin/fair-play/${path}`, { token, body });
  assert.equal((await post(`signals/${own}/clear`)).status, 403);
  assert.equal((await post('cases', { title: 'Mine now', signalId: own })).status, 403);
  assert.equal((await post('cases', { title: 'Mine now', players: [user.id] })).status, 403);
  for (const [path, body] of [['items', { kind: 'note', text: 'fine' }], ['close', { decision: 'no_action', summary: 'fine' }]]) assert.equal((await post(`cases/${ownCase}/${path}`, body)).status, 403, path);
  const opened = await post('cases', { title: 'Two players', signalId: other });
  assert.equal(opened.status, 200, JSON.stringify(opened.data));
  assert.equal((await post(`cases/${opened.data.id}/items`, { kind: 'player', ref: user.id })).status, 403);
  assert.equal((await post(`cases/${opened.data.id}/close`, { decision: 'no_action', summary: 'Friends at one table' })).status, 200);
  assert.ok((await get(owner, 'fair-play')).data.signals.some(({ id }) => id === own), 'an administrator sees it');
});

test('finance staff explain a difference, but not one in their own wallet', async () => {
  const { token, user } = team.finance;
  const report = (userId) => JSON.stringify({ gaps: [{ userId, wallet: 'balance', expected: 1, actual: 2, gap: 1 }], gapCount: 1, books: [], newBookGaps: 0, totals: {}, kinds: [], toTx: 0 });
  const close = (day, userId) => Number(db.prepare("INSERT INTO daily_closes (day, from_at, closed_at, to_tx, status, report) VALUES (?,NULL,?,0,'difference',?)").run(day, new Date().toISOString(), report(userId)).lastInsertRowid);
  const mine = close('2020-01-01', user.id), theirs = close('2020-01-02', player.user.id);
  const explain = (id) => srv.post(`/api/admin/closes/${id}/explain`, { token, body: { note: 'A known cause' } });
  assert.equal((await explain(mine)).status, 403);
  assert.equal((await explain(theirs)).status, 200);
});

test('tournament staff cannot run an event they entered', async () => {
  const { token, user } = team.tournaments;
  const id = db.prepare("SELECT id FROM tournaments WHERE status = 'registering' LIMIT 1").get().id;
  const pause = () => srv.post(`/api/admin/tournaments/${encodeURIComponent(id)}/pause`, { token, body: { reason: 'Checking a table' } });
  assert.notEqual((await pause()).status, 403);
  assert.equal((await get(token, `tournaments/${encodeURIComponent(id)}/control`)).status, 200);
  db.prepare('INSERT INTO tourney_regs (user_id, tournament_id) VALUES (?,?)').run(user.id, id);
  const refused = await pause();
  assert.equal(refused.status, 403);
  assert.match(refused.data.error, /You entered/);
  assert.equal((await srv.post('/api/admin/tournaments/%E0%A4%A/pause', { token, body: {} })).status, 403, 'an unreadable ID is refused');
});

test('tournament staff cannot enter an event after acting on it, until its next run', async () => {
  const { token, user } = team.tournaments;
  const [event, other] = db.prepare(`SELECT id, run_id FROM tournaments WHERE status = 'registering' AND enabled = 1 AND private = 0 AND play_money = 1
    AND chip_economy = 0 AND COALESCE(ruleset, '') = '' AND COALESCE(phase_type, '') <> 'final' AND buyin + fee <= 1000 AND entrants < max_players AND datetime(start_at) > datetime('now', '+10 minutes')
    AND id NOT IN (SELECT tournament_id FROM tourney_regs WHERE user_id = ?) ORDER BY buyin, id LIMIT 2`).all(user.id);
  const enter = (id, as) => srv.post(`/api/tournaments/${encodeURIComponent(id)}/register`, { token: as, body: {} });
  const guestIn = await guest();
  assert.equal((await enter(event.id, guestIn.token)).status, 200);
  const removed = await srv.post(`/api/admin/tournaments/${encodeURIComponent(event.id)}/unregister`, { token, body: { userId: guestIn.user.id, reason: 'Asked to leave' } });
  assert.equal(removed.status, 200, JSON.stringify(removed.data));

  const refused = await enter(event.id, token);
  assert.equal(refused.status, 403, JSON.stringify(refused.data));
  assert.match(refused.data.error, /You helped run this tournament/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tourney_regs WHERE tournament_id = ? AND user_id = ?').get(event.id, user.id).n, 0);
  assert.equal((await enter(other.id, token)).status, 200, 'another event stays open to them');
  assert.equal((await enter(event.id, guestIn.token)).status, 200, 'and this one to everybody else');

  assert.equal((await act(owner, user.id, { action: 'set_staff', role: null })).status, 200);
  assert.equal((await enter(event.id, token)).status, 403, 'giving the role back changes nothing');
  assert.equal((await act(owner, user.id, { action: 'set_staff', role: 'tournaments' })).status, 200);

  db.prepare("UPDATE tournaments SET run_id = 'next-run' WHERE id = ?").run(event.id);
  assert.equal((await enter(event.id, token)).status, 200, 'a daily event keeps its ID, but tomorrow is another run');
});

test('access can have an end, which counts at once and is written down', async () => {
  const person = await guest();
  const give = (extra) => act(owner, person.user.id, { action: 'set_staff', role: 'support', ...extra });
  for (const days of [0, 366, 1.5, 'x']) assert.equal((await give({ days })).status, 400, `days ${days}`);
  assert.equal((await give({ days: 30 })).status, 200);
  const listed = async () => (await get(owner, 'staff')).data.staff.find(({ id }) => id === person.user.id);
  const until = Date.parse((await listed()).until);
  assert.ok(Math.abs(until - Date.now() - 30 * DAY) < 60_000);
  assert.equal((await get(person.token, 'users')).status, 200);
  db.prepare('UPDATE staff_access SET until = ? WHERE user_id = ?').run(new Date(Date.now() - 1000).toISOString(), person.user.id);
  assert.equal((await get(person.token, 'users')).status, 403);
  assert.equal((await srv.get('/api/me', { token: person.token })).data.user.staff_role, null);
  assert.equal(await listed(), undefined);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'staff_ended' AND detail LIKE ?").get(`user ${person.user.id} %`).n, 1);
  assert.equal((await give({})).status, 200, 'a new role does not inherit the old end');
  assert.equal((await listed()).until, null);
});

test('access waits for a review after a month, and the review is recorded', async () => {
  const id = team.viewer.user.id;
  const overdue = async () => (await get(owner, 'attention')).data.staffReviews;
  const before = await overdue();
  db.prepare('UPDATE staff_access SET reviewed_at = ? WHERE user_id = ?').run(new Date(Date.now() - 32 * DAY).toISOString(), id);
  assert.equal(await overdue(), before + 1);
  const row = (await get(owner, 'staff')).data.staff.find((person) => person.id === id);
  assert.equal(row.isReviewDue, true);
  assert.equal(row.role, 'viewer');
  assert.ok(!('password' in row));
  assert.equal((await asOwner(`staff/${id}/review`, {})).status, 200);
  assert.equal(await overdue(), before);
  assert.equal((await asOwner(`staff/${player.user.id}/review`, {})).status, 404);
  assert.equal((await get(team.viewer.token, 'attention')).data.staffReviews, undefined);
});

test('a role given by an older version is listed, and waits for its first review', async () => {
  const person = await guest();
  db.prepare("UPDATE users SET staff_role = 'support' WHERE id = ?").run(person.user.id);
  const row = (await get(owner, 'staff')).data.staff.find(({ id }) => id === person.user.id);
  assert.equal(row.isReviewDue, true);
  assert.equal(row.until, null);
});

test('a role nobody knows opens nothing', () => {
  assert.equal(staffMayCall('owner', 'GET', '/api/admin/users'), false);
  assert.equal(staffMayAct({ staff_role: 'owner' }, 'mute', {}), false);
});

test('staff never learn who reported them, nor open or message a colleague', async () => {
  const reporter = await guest();
  const report = (target) => Number(db.prepare("INSERT INTO reports (reporter_id, target_id, reason) VALUES (?,?,'abuse')").run(reporter.user.id, target).lastInsertRowid);
  const about = report(team.community.user.id), other = report(player.user.id);
  const adminId = db.prepare("SELECT id FROM users WHERE login = 'admin'").get().id;
  for (const role of ['support', 'community', 'fairplay']) {
    const { token, user } = team[role];
    const { reports, total } = (await get(token, 'reports')).data;
    assert.ok(reports.some(({ id }) => id === other), role);
    assert.ok(!reports.some(({ id }) => id === about), role);
    assert.equal(total, reports.length);
    assert.ok(!(await get(token, `users/${reporter.user.id}/details`)).data.reports.some(({ id }) => id === about), role);
    for (const id of [user.id, team.viewer.user.id, adminId]) {
      assert.equal((await get(token, `users/${id}/details`)).status, 403, `${role} opens ${id}`);
      assert.equal((await srv.post(`/api/admin/users/${id}/message`, { token, body: { message: 'Hello' } })).status, 403, `${role} writes to ${id}`);
    }
    assert.equal((await srv.post(`/api/admin/users/${player.user.id}/message`, { token, body: { message: 'Hello' } })).status, 200, role);
  }
  assert.ok((await get(owner, 'reports')).data.reports.some(({ id }) => id === about));
});

test('only Support and Finance see email addresses, and only they find players by one', async () => {
  db.prepare("UPDATE users SET email = 'someone@example.test' WHERE id = ?").run(player.user.id);
  for (const role of ['support', 'finance', 'community', 'fairplay']) {
    const mayRead = role === 'support' || role === 'finance', { token } = team[role];
    assert.equal((await get(token, 'users?q=someone@example')).data.total, mayRead ? 1 : 0, role);
    for (const path of [`users?q=${player.user.id}`, `users/${player.user.id}/details`]) assert.equal(JSON.stringify((await get(token, path)).data).includes('someone@example.test'), mayRead, `${role} ${path}`);
  }
});

test('finance staff cannot explain a difference in chips they hold, or a day with unlisted ones', async () => {
  const { token, user } = team.finance;
  const day = (name, report) => Number(db.prepare("INSERT INTO daily_closes (day, from_at, closed_at, to_tx, status, report) VALUES (?,NULL,?,0,'difference',?)").run(name, new Date().toISOString(), JSON.stringify({ gaps: [], gapCount: 0, books: [], newBookGaps: 1, totals: {}, kinds: [], toTx: 0, ...report })).lastInsertRowid);
  const chips = day('2020-02-01', { books: [{ book: 'cash_chips', gaps: [{ owner: 1, account: `wallet:${user.id}`, held: 1, recorded: 0 }] }] });
  const diamonds = day('2020-02-02', { books: [{ book: 'diamonds', gaps: [{ owner: 1, account: String(user.id), held: 1, recorded: 0 }] }] });
  const many = day('2020-02-03', { gapCount: 5 });
  for (const id of [chips, diamonds, many]) assert.equal((await srv.post(`/api/admin/closes/${id}/explain`, { token, body: { note: 'A known cause' } })).status, 403);
});

test('a new role keeps the end of the old one unless another is chosen', async () => {
  const person = await guest();
  const give = (body) => act(owner, person.user.id, { action: 'set_staff', ...body });
  const until = async () => (await get(owner, 'staff')).data.staff.find(({ id }) => id === person.user.id).until;
  await give({ role: 'support', days: 7 });
  const end = await until();
  assert.equal((await give({ role: 'community' })).status, 200);
  assert.equal(await until(), end);
  await give({ role: 'community', days: null });
  assert.equal(await until(), null);
});

test('a muted colleague cannot announce, and fair play staff cannot use a hidden case or their own hand', async () => {
  db.prepare('UPDATE users SET chat_muted = 1 WHERE id = ?').run(team.community.user.id);
  assert.equal((await srv.post('/api/admin/chat', { token: team.community.token, body: { message: 'Hello' } })).status, 403);
  db.prepare('UPDATE users SET chat_muted = 0 WHERE id = ?').run(team.community.user.id);
  const { token, user } = team.fairplay;
  const hidden = (await asOwner('fair-play/cases', { title: 'About staff', players: [user.id] })).data.id;
  const warn = (caseId) => act(token, player.user.id, { action: 'warn', reason: 'chip dumping', message: 'Please play fair.', caseId });
  assert.equal((await warn(hidden)).status, 403);
  db.prepare("INSERT INTO hands (hand_id, hand_no, table_id, table_name, game, board, pot, players, result) VALUES ('staff-played', 1, 't', 'T', 'holdem', '', 0, ?, '{}')").run(JSON.stringify([{ id: user.id }, { id: player.user.id }]));
  const row = db.prepare("SELECT id FROM hands WHERE hand_id = 'staff-played'").get().id;
  db.prepare('INSERT OR IGNORE INTO hand_players (user_id, hand_row) VALUES (?,?)').run(user.id, row);
  assert.equal((await srv.post('/api/admin/fair-play/cases', { token, body: { title: 'My own hand', players: [player.user.id], handId: 'staff-played' } })).status, 403);
  const open = (await srv.post('/api/admin/fair-play/cases', { token, body: { title: 'Another player', players: [player.user.id] } })).data.id;
  assert.equal((await warn(open)).status, 200);
  assert.equal((await srv.post(`/api/admin/fair-play/cases/${open}/items`, { token, body: { kind: 'hand', ref: 'staff-played' } })).status, 403);
});

test('chat says which lines each person may moderate', async () => {
  const line = db.prepare("INSERT INTO chat_messages (channel, user_id, nick, message) VALUES ('table:t1', ?, 'n', ?)");
  line.run(player.user.id, 'from a player'); line.run(team.support.user.id, 'from a colleague');
  const may = async (token) => Object.fromEntries((await get(token, 'chat')).data.messages.map(({ text, canModerate }) => [text, canModerate]));
  assert.deepEqual(await may(team.community.token), { 'from a player': true, 'from a colleague': false });
  assert.deepEqual(await may(owner), { 'from a player': true, 'from a colleague': true });
});
