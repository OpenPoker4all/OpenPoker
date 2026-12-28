// SPDX-License-Identifier: AGPL-3.0-only
// Any ID opens its page, everything about one thing is one list, and any saved setting can be put back.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isoTime, mergeTimeline } from './admin-timeline.js';
import { versionsFrom } from './admin-versions.js';
import { catchUpAuditTargets, ensureAuditTargets, indexAuditTargets, targetsOf } from './audit-targets.js';
import { openFixtureDb, startServer, writeFixture } from './test-helpers.js';

let srv, admin, player, other;
const get = (route, token = admin) => srv.get(route, { token });
const post = (route, body, token = admin) => srv.post(route, { token, body });
const read = (work) => { const db = openFixtureDb(srv.dataDir); try { return work(db); } finally { db.close(); } };
const find = async (q) => (await get(`/api/admin/find?q=${encodeURIComponent(q)}`)).data.results;
const versions = async (kind, id = '') => (await get(`/api/admin/versions?kind=${kind}&id=${encodeURIComponent(id)}`)).data;
const versionBody = (kind, id, version) => get(`/api/admin/versions?kind=${kind}&id=${encodeURIComponent(id)}&version=${version}`);
const timeline = async (kind, id, rest = '') => (await get(`/api/admin/timeline?kind=${kind}&id=${encodeURIComponent(id)}${rest}`)).data;
const TABLE = { id: 'fu-table', name: 'First name', game: 'holdem', category: 'Gold', sb: 100, bb: 200, min_buyin: 2000, max_buyin: 20000, seats: 6 };
const EVENT = { id: 'fu-event', name: 'Evening event', game: 'holdem', buyin: 1000, fee: 100, start_at: '2099-01-01T10:00:00.000Z', max_players: 90, table_size: 6 };
const row = (table, id) => read((db) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id));

before(async () => {
  srv = await startServer();
  admin = await srv.login('admin', 'admin123');
  player = (await srv.post('/api/auth/register', { body: { login: 'fu_player', nick: 'Finder', password: 'secret12', email: 'someone@example.com' } })).data;
  other = (await srv.post('/api/auth/register', { body: { login: 'fu_other', nick: 'real_100', password: 'secret12' } })).data;
});
after(async () => { await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); });

test('each audit row leads to what it is about, and text people typed cannot point elsewhere', () => {
  const cases = [
    ['credit', 'user 7 500: thanks, user 8', ['player 7']],
    ['ban', 'user 7 (changed): reason', ['player 7']],
    ['set', '{"userId":7,"changes":{}}', ['player 7']],
    ['bad_beat_jackpot', 'user 7 cheated 5000 x', []], ['announcement', 'user 7 is great', []],
    ['admin_table_kick', '{"tableId":"t1","userId":7}', ['player 7', 'table t1']],
    ['save_table', '{"id":"t1","changes":{}}', ['table t1']],
    ['close_table', 't1', ['table t1']],
    ['duplicate_table', 't1 -> t2', ['table t1', 'table t2']],
    ['table_mute', 't1 user 7', ['table t1', 'player 7']],
    ['save_tournament', '{"id":"e1","name":"x"}', ['tournament e1']],
    ['archive_tournament', 'e1: Big event', ['tournament e1']],
    ['tournament_level', 'e1: L4', ['tournament e1']],
    ['tournament_end', 'Big event winner Bob 5', []],
    ['chat_delete', 'msg 4 table:t1 user 7 (nick): user 9', ['player 7', 'table t1']],
    ['chat_delete', 'something else user 9', []],
    ['save_mission', '{"id":"m1"}', ['mission m1']],
    ['settings', '{"rake_percent":{"from":5,"to":4}}', ['settings platform']],
    ['undo', '{"of":3,"action":"credit","detail":"user 7 500: x"}', ['player 7']],
    ['report', 'target Bob (12) (9) — spam', []],
    ['admin_club_order_refunded', '{"orderId":"o1"}', ['order o1']],
    ['password_changed', '', []], ['backup', 'x 5 bytes', []], ['settings', '{"broken', []],
  ];
  for (const [action, detail, expected] of cases) {
    assert.deepEqual(targetsOf({ action, detail }).map((item) => `${item.kind} ${item.target}`), expected, `${action} ${detail}`);
  }
});

test('the audit index is read in steps, stays up to date and starts again after rows are put back', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT NOT NULL, detail TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))");
  ensureAuditTargets(db);
  const add = (id, detail) => db.prepare("INSERT INTO audit_log (id, actor, action, detail) VALUES (?, 'a', 'credit', ?)").run(id, detail);
  const about = (id) => db.prepare("SELECT audit_id FROM audit_targets WHERE kind = 'player' AND target = ?").all(String(id)).map((item) => item.audit_id);
  add(1, 'user 7 1: x'); add(2, 'user 8 1: x'); add(5, 'user 7 1: x');
  assert.ok(indexAuditTargets(db, 2) > 0, 'one step leaves some waiting');
  assert.equal(catchUpAuditTargets(db), true);
  assert.deepEqual(about(7), [1, 5]);
  add(3, 'user 7 9: x');
  db.exec('INSERT INTO audit_put_back (audit_id) VALUES (3)');
  assert.equal(catchUpAuditTargets(db), true);
  assert.deepEqual(about(7), [1, 3, 5], 'a row put back below the last one read is found too');
  db.close();
});

test('versions are worked out by walking back, also over changes the game made and a deletion', () => {
  const step = (id, action, detail) => ({ id, actor: 'a', created_at: 'x', action, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  const change = (from, to) => ({ from, to });
  const current = { name: 'C', start_at: 'day 3', status: 'running' };
  const { versions: found, isComplete } = versionsFrom('tournament', current, [
    step(9, 'save_tournament', { created: false, changes: { name: change('B', 'C') } }),
    step(7, 'save_tournament', { created: false, changes: { start_at: change('day 1', 'day 2') } }),
    step(5, 'save_tournament', { created: true, changes: { name: change(null, 'B'), start_at: change(null, 'day 1') } }),
  ]);
  assert.equal(isComplete, true);
  assert.deepEqual(found.map((v) => [v.id, v.event, v.state?.name, v.state?.start_at]), [[9, 'saved', 'C', 'day 3'], [7, 'saved', 'B', 'day 2'], [5, 'created', 'B', 'day 1']]);

  const deleted = versionsFrom('mission', null, [step(4, 'delete_mission', { id: 'm', deleted: { title: 'T', goal: 2 } }), step(3, 'save_mission', { id: 'm', changes: { goal: change(1, 2) } })]);
  assert.deepEqual(deleted.versions.map((v) => [v.id, v.event, v.state?.goal]), [[4, 'deleted', undefined], [3, 'saved', 2], [0, 'before', 1]]);
  assert.equal(versionsFrom('table', { name: 'A' }, [step(4, 'save_table', 'fu-table')]).isComplete, false, 'an old row without values ends the walk');
});

test('a page of the timeline neither repeats nor skips a row, and survives rows that arrive meanwhile', () => {
  const rows = { money: [9, 6, 3, 2], hands: [8, 7, 5, 1] };
  const sources = Object.fromEntries(Object.keys(rows).map((name) => [name, (_id, before, limit) => rows[name].filter((id) => id < before).sort((a, b) => b - a).slice(0, limit)
    .map((id) => ({ id, at: `2026-01-0${id} 10:00:00` }))]));
  const seen = [];
  let before = '';
  for (let page = 0; page < 9 && before !== null; page += 1) {
    const cursor = Object.fromEntries(before.split(',').filter(Boolean).map((part) => [part.split(':')[0], Number(part.split(':')[1])]));
    const result = mergeTimeline(sources, 1, cursor, 3);
    seen.push(...result.events.map((event) => event.id));
    before = result.before;
    if (page === 0) rows.money.push(10);
  }
  assert.deepEqual(seen, [9, 8, 7, 6, 5, 3, 2, 1]);
});

test('stored times are read as UTC, with and without milliseconds', () => {
  assert.equal(isoTime('2026-01-02 10:00:00'), '2026-01-02T10:00:00.000Z');
  assert.equal(isoTime('2026-01-02 10:00:00.123'), '2026-01-02T10:00:00.123Z');
  assert.equal(isoTime('2026-01-02T10:00:00.123Z'), '2026-01-02T10:00:00.123Z');
  assert.equal(isoTime('nonsense'), null);
});

test('any ID or name finds its page', async () => {
  await post('/api/admin/tables', TABLE);
  await post('/api/admin/tournaments', EVENT);
  await post(`/api/admin/users/${player.user.id}`, { action: 'credit', amount: 700, reason: 'finder test' });
  writeFixture(srv.dataDir, (db) => {
    const players = JSON.stringify([{ id: player.user.id, nick: 'Finder', seat: 0, cards: ['As', 'Kd'], win: 300, totalBet: 150 }, { id: other.user.id, nick: 'Other', seat: 1, cards: ['2c', '2d'], win: 0, totalBet: 150 }]);
    const add = db.prepare('INSERT INTO hands (hand_no, hand_id, table_id, table_name, game, players, board, pot, result, actions, tournament_id) VALUES (1,?,?,?,?,?,?,?,?,?,?)');
    add.run('fu-table-1700000000000-1', 'fu-table', 'First name', 'holdem', players, '', 300, '{}', '[]', null);
    add.run('gone-table-1700000000001-1', 'gone-table', 'Gone table', 'holdem', players, '', 300, '{}', '[]', null);
    add.run('room-9-1700000000002-1', 'room-9', 'Evening event', 'holdem', players, '', 300, '{}', '[]', 'fu-event');
    db.prepare("INSERT INTO reports (reporter_id, target_id, reason, hand_id) VALUES (?, ?, 'collusion', 'fu-table-1700000000000-1')").run(other.user.id, player.user.id);
  });
  const first = async (q) => { const [top] = await find(q); return top && `${top.kind} ${top.id}`; };
  assert.equal(await first(`#${player.user.id}`), `player ${player.user.id}`);
  assert.equal(await first('Finder'), `player ${player.user.id}`);
  assert.equal(await first('fu-table-1700000000000-1'), 'hand fu-table-1700000000000-1');
  assert.equal(await first('fu-table'), 'table fu-table');
  assert.equal(await first('gone-table'), 'table gone-table', 'a deleted table is found through its hands');
  assert.equal(await first('room-9'), 'tournament fu-event', 'an event table leads to its event');
  assert.equal(await first('fu-event'), 'tournament fu-event');
  assert.equal(await first('real_100'), `player ${other.user.id}`, 'signs a search uses are plain text here');
  assert.deepEqual((await find('l_1%')).filter((r) => r.kind === 'player'), []);
  assert.ok((await find('rake')).some((r) => r.kind === 'settings' && r.id === 'rake_percent'));

  const byEmail = (await find('someone@example.com'))[0];
  assert.equal(byEmail.by, 'email');
  assert.equal(JSON.stringify(byEmail).includes('someone@'), false, 'the address itself is not sent');

  const payment = read((db) => db.prepare("SELECT id FROM transactions WHERE user_id = ? AND kind = 'admin' ORDER BY id DESC").get(player.user.id));
  const found = (await find(String(payment.id))).find((r) => r.kind === 'transaction');
  assert.equal(found.facts.amount, 700);
  assert.deepEqual(found.people, [{ id: player.user.id, nick: 'Finder', role: 'player' }]);
});

test('only administrators search, and a search needs something to look for', async () => {
  for (const route of ['/api/admin/find?q=Finder', `/api/admin/timeline?kind=player&id=${player.user.id}`, '/api/admin/versions?kind=settings']) {
    assert.equal((await srv.get(route, { token: player.token })).status, 403, route);
    assert.equal((await srv.get(route)).status, 401, route);
    assert.equal((await post(route)).status, 405, route);
  }
  for (const route of ['find?q=', 'find?q=a', `find?q=${'x'.repeat(201)}`, 'timeline?kind=player&id=abc', 'timeline?kind=constructor&id=1', `timeline?kind=player&id=${player.user.id}&only=toString`,
    `timeline?kind=player&id=${player.user.id}&before=money:1;x`, 'versions?kind=users&id=1', 'versions?kind=table', 'versions?kind=table&id=fu-table&version=x']) {
    assert.equal((await get(`/api/admin/${route}`)).status, 400, route);
  }
  for (const route of ['timeline?kind=player&id=99999999', 'timeline?kind=table&id=never-was', 'versions?kind=table&id=never-was', 'versions?kind=table&id=fu-table&version=999999']) {
    assert.equal((await get(`/api/admin/${route}`)).status, 404, route);
  }
});

test('a player has one timeline of money, hands, reports and changes, without cards', async () => {
  const all = await timeline('player', player.user.id);
  const types = new Set(all.events.map((event) => event.type));
  for (const type of ['money', 'hands', 'reports', 'sessions', 'account', 'changes']) assert.ok(types.has(type), type);
  assert.ok(all.events.some((event) => event.type === 'changes' && event.action === 'credit'));
  assert.equal(/"As"|"cards"|token/.test(JSON.stringify(all)), false);
  const hand = all.events.find((event) => event.type === 'hands');
  assert.deepEqual([hand.paid_in, hand.won, hand.winners], [150, 300, ['Finder']]);
  const times = all.events.map((event) => event.at);
  assert.deepEqual(times, [...times].sort().reverse());
  assert.ok(times.every((at) => /T.*Z$/.test(at)));

  const money = await timeline('player', player.user.id, '&only=money');
  assert.ok(money.events.length && money.events.every((event) => event.type === 'money'));
  assert.ok(read((db) => db.prepare("SELECT 1 FROM audit_log WHERE action = 'view_player' AND detail = ?").get(`user ${player.user.id}`)), 'looking at it is recorded');
});

test('tables and events have a timeline too, also after they are deleted', async () => {
  assert.deepEqual([...new Set((await timeline('table', 'fu-table')).events.map((event) => event.type))].sort(), ['changes', 'hands']);
  const event = await timeline('tournament', 'fu-event');
  assert.equal(event.name, 'Evening event');
  assert.ok(event.events.some((item) => item.type === 'hands'));
  const gone = await timeline('table', 'gone-table');
  assert.equal(gone.exists, false);
  assert.equal(gone.events.length, 1);
});

test('an old version of a table goes back through the ordinary save, and becomes the newest version', async () => {
  await post('/api/admin/tables', { ...TABLE, name: 'Second name', enabled: false });
  await post('/api/admin/tables', { ...TABLE, name: 'Third name', max_buyin: 30000 });
  const list = await versions('table', 'fu-table');
  assert.deepEqual(list.versions.map((v) => v.event), ['saved', 'saved', 'created']);
  assert.deepEqual(list.versions[0].putBack, {}, 'the newest version is what is saved');
  assert.deepEqual(list.versions[1].putBack, { name: { from: 'Third name', to: 'Second name' }, max_buyin: { from: 30000, to: 20000 }, enabled: { from: 1, to: 0 } });

  const { data } = await versionBody('table', 'fu-table', list.versions[1].id);
  assert.equal(data.latest, list.latest);
  assert.equal((await post('/api/admin/tables', data.save)).status, 200);
  const saved = row('tables', 'fu-table');
  assert.deepEqual([saved.name, saved.max_buyin, saved.enabled], ['Second name', 20000, 0]);
  const next = await versions('table', 'fu-table');
  assert.equal(next.versions.length, 4);
  assert.equal((await versionBody('table', 'fu-table', next.versions[0].id)).status, 409, 'nothing to put back');
});

test('a deleted table, mission, promotion and event can be put back', async () => {
  await post('/api/admin/tables', { delete: true, id: 'fu-table' });
  const table = await versions('table', 'fu-table');
  assert.deepEqual([table.exists, table.versions[0].event], [false, 'deleted']);
  const { data } = await versionBody('table', 'fu-table', table.versions[1].id);
  assert.equal((await post('/api/admin/tables', data.save)).status, 200);
  assert.equal(row('tables', 'fu-table').name, 'Second name');
  assert.equal(row('tables', 'fu-table').enabled, 0);

  await post('/api/admin/missions', { id: 'fu-mission', title: 'Win ten', goal: 10, reward: 5, active: false });
  await post('/api/admin/missions', { id: 'fu-mission', delete: true });
  assert.deepEqual((await find('fu-mission')).map((r) => [r.kind, r.flag]), [['mission', 'deleted']]);
  const mission = await versions('mission', 'fu-mission');
  await post('/api/admin/missions', (await versionBody('mission', 'fu-mission', mission.versions[1].id)).data.save);
  assert.deepEqual([row('missions', 'fu-mission').title, row('missions', 'fu-mission').active], ['Win ten', 0]);

  const { data: banner } = await post('/api/admin/banners', { slot: 'home', title: 'Old promotion', enabled: false });
  await post('/api/admin/banners', { id: banner.id, delete: true });
  const promotion = await versions('banner', String(banner.id));
  const again = await post('/api/admin/banners', (await versionBody('banner', String(banner.id), promotion.versions[1].id)).data.save);
  assert.equal(again.data.id, banner.id, 'under its own number');
  assert.deepEqual([again.status, row('banners', again.data.id).title, row('banners', again.data.id).enabled], [200, 'Old promotion', 0]);

  await post('/api/admin/tournaments', { ...EVENT, id: 'fu-short', name: 'Short lived' });
  await post('/api/admin/tournaments', { id: 'fu-short', delete: true });
  assert.equal(row('tournaments', 'fu-short'), undefined);
  const event = await versions('tournament', 'fu-short');
  assert.equal((await post('/api/admin/tournaments', (await versionBody('tournament', 'fu-short', event.versions[1].id)).data.save)).status, 200);
  assert.deepEqual([row('tournaments', 'fu-short').name, row('tournaments', 'fu-short').enabled, row('tournaments', 'fu-short').status], ['Short lived', 0, 'cancelled'], 'it comes back closed');
  assert.deepEqual(event.versions[1].putBack.status, { from: null, to: 'cancelled' }, 'and the list says so');
});

test('an old version of an event never opens, closes or cancels it, and entries lock it', async () => {
  await post('/api/admin/tournaments', { ...EVENT, name: 'Late event', gtd: 0, enabled: false });
  await post('/api/admin/tournaments', { ...EVENT, name: 'Late event', enabled: true });
  const list = await versions('tournament', 'fu-event');
  assert.deepEqual(list.versions[1].putBack, {}, 'only its open state differs');
  const first = list.versions.at(-1);
  assert.deepEqual(Object.keys(first.putBack), ['name']);
  assert.equal((await post('/api/admin/tournaments', (await versionBody('tournament', 'fu-event', first.id)).data.save)).status, 200);
  assert.deepEqual([row('tournaments', 'fu-event').name, row('tournaments', 'fu-event').enabled], ['Evening event', 1]);

  writeFixture(srv.dataDir, (db) => db.exec("UPDATE tournaments SET entrants = 1 WHERE id = 'fu-event'"));
  assert.match((await versions('tournament', 'fu-event')).blocked, /entered/);
  assert.equal((await versionBody('tournament', 'fu-event', first.id)).status, 409);
});

test('platform and casino settings go back to any recorded version', async () => {
  const start = (await get('/api/admin/settings')).data.settings.rake_percent;
  await post('/api/admin/settings', { rake_percent: 4 });
  await post('/api/admin/settings', { rake_percent: 3, rake_cap: 500 });
  const list = await versions('settings');
  assert.deepEqual(list.versions[1].putBack.rake_percent, { from: 3, to: 4 });
  const { data } = await versionBody('settings', '', 0);
  assert.equal(data.save.rake_percent, start);
  assert.equal((await post('/api/admin/settings', data.save)).status, 200);
  assert.equal((await get('/api/admin/settings')).data.settings.rake_percent, start);

  assert.equal((await post('/api/admin/casino/config', { maintenanceMessage: 'First' })).status, 200);
  await post('/api/admin/casino/config', { maintenanceMessage: 'Second' });
  const casino = await versions('casino');
  assert.deepEqual(casino.versions[1].putBack, { maintenanceMessage: { from: 'Second', to: 'First' } });
  const old = (await versionBody('casino', '', casino.versions[1].id)).data.save;
  assert.deepEqual((await post('/api/admin/casino/config', old)).data.config.maintenanceMessage, 'First');
});

test('creating a mission or promotion is its first version, so nothing empty can be put back', async () => {
  await post('/api/admin/missions', { id: 'fu-first', title: 'M1', goal: 5, reward: 100, active: false });
  assert.deepEqual((await versions('mission', 'fu-first')).versions.map((v) => [v.id > 0, v.event]), [[true, 'created']]);
  const older = versionsFrom('mission', { title: 'T' }, [{ id: 1, action: 'save_mission', detail: JSON.stringify({ id: 'x', changes: Object.fromEntries(['title', 'description', 'goal', 'reward', 'reward_kind', 'active', 'sort'].map((f) => [f, { from: null, to: 1 }])) }) }]);
  assert.deepEqual(older.versions.map((v) => v.event), ['created'], 'also for rows that do not say it');
});

test('undoing a change is a version too', async () => {
  const mission = { id: 'fu-undo', title: 'A', goal: 5, reward: 100, active: false };
  await post('/api/admin/missions', mission);
  await post('/api/admin/missions', { ...mission, reward: 200 });
  const change = (await versions('mission', 'fu-undo')).latest;
  await post('/api/admin/missions', { ...mission, reward: 200, title: 'B' });
  const before = await versions('mission', 'fu-undo');
  assert.equal((await post(`/api/admin/audit/${change}/undo`)).status, 200);
  const list = await versions('mission', 'fu-undo');
  assert.ok(list.latest > before.latest, 'an open list notices it');
  assert.deepEqual(list.versions[0].changes, { reward: { from: 200, to: 100 } });
  assert.deepEqual(list.versions[1].putBack, { reward: { from: 100, to: 200 } });
  assert.deepEqual(list.versions[2].putBack, { title: { from: 'B', to: 'A' }, reward: { from: 100, to: 200 } });
});

test('something removed without a full record cannot be made up again', async () => {
  await post('/api/admin/tables', { ...TABLE, id: 'fu-gone' });
  await post('/api/admin/tables', { ...TABLE, id: 'fu-gone', name: 'Edited' });
  writeFixture(srv.dataDir, (db) => { db.exec("DELETE FROM tables WHERE id = 'fu-gone'"); db.exec("INSERT INTO audit_log (actor, action, detail) VALUES ('fu_player', 'delete_host_table', 'fu-gone')"); });
  const list = await versions('table', 'fu-gone');
  assert.match(list.blocked, /not recorded/);
  assert.equal((await versionBody('table', 'fu-gone', list.versions[1].id)).status, 409);
});

test('an event keeps its start when the old one has passed', async () => {
  await post('/api/admin/tournaments', { ...EVENT, id: 'fu-past', name: 'Moved', start_at: new Date(Date.now() - 3600_000).toISOString() });
  await post('/api/admin/tournaments', { ...EVENT, id: 'fu-past', name: 'Moved on' });
  const list = await versions('tournament', 'fu-past');
  assert.deepEqual(Object.keys(list.versions[1].putBack), ['name']);
});

test('a freed name does not bring its history along, and "system" is nobody', async () => {
  const system = (await srv.post('/api/auth/register', { body: { login: 'system', nick: 'Sys', password: 'secret12' } })).data;
  const freed = (await srv.post('/api/auth/register', { body: { login: 'fu_freed', nick: 'Freed', password: 'secret12' } })).data;
  writeFixture(srv.dataDir, (db) => {
    const add = db.prepare('INSERT INTO audit_log (actor, action, detail, created_at) VALUES (?, ?, ?, ?)');
    add.run('system', 'seed', 'x', '2099-01-01 00:00:00');
    add.run('fu_freed', 'announcement', 'from the one before', '2020-01-01 00:00:00');
  });
  for (const id of [system.user?.id, freed.user.id].filter(Boolean)) {
    const { events } = await timeline('player', id, '&only=changes');
    assert.deepEqual(events.filter((event) => ['seed', 'announcement'].includes(event.action)), []);
  }
});

test('a player is also found by account number, unless that number is a name someone else has or had', async () => {
  const register = async (login, nick) => (await srv.post('/api/auth/register', { body: { login, nick, password: 'secret12' } })).data.user.id;
  const [plain, taken, freed] = [await register('fu_number', 'Number'), await register('fu_taken', 'Taken'), await register('fu_before', 'Before')];
  const named = await register('fu_named', 'Named'), gone = await register('fu_gone', 'Gone');
  writeFixture(srv.dataDir, (db) => {
    db.prepare('UPDATE users SET login = ? WHERE id = ?').run(String(taken), named);
    db.prepare('UPDATE users SET login = ? WHERE id = ?').run(`deleted:${gone}:${freed}`, gone);
    const add = db.prepare("INSERT INTO audit_log (actor, action, detail) VALUES (?, 'organizer_free_week_started', '{}')");
    for (const id of [plain, taken, freed]) add.run(String(id));
  });
  const weeks = async (id) => (await timeline('player', id, '&only=changes')).events.filter((event) => event.action === 'organizer_free_week_started').length;
  assert.deepEqual([await weeks(plain), await weeks(taken), await weeks(freed)], [1, 0, 0]);
});

test('amounts say when they are whole chips', async () => {
  const event = await timeline('tournament', 'fu-event', '&only=hands');
  assert.equal(event.events[0].whole_chips, 1);
  assert.equal((await timeline('table', 'gone-table', '&only=hands')).events[0].whole_chips, 0);
  assert.equal((await get('/api/admin/hands/room-9-1700000000002-1')).data.hand.whole_chips, 1);
  assert.equal((await versions('table', 'fu-table')).wholeChips, false);
});
