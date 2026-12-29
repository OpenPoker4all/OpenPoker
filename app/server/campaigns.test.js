// SPDX-License-Identifier: AGPL-3.0-only
// A promotion reaches the right players, pays each of them what it says, never passes its budget,
// stops by itself and reports what it did.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ensureHandIndex } from './admin-hands.js';
import { CAMPAIGN_FIELDS, parseCampaign, promisedAs, startError } from './campaign-rules.js';
import { createCampaigns } from './campaigns.js';
import { needsConfirmedLogin } from './control-actions.js';
import { nextSseEvent, openFixtureDb, startServer, writeFixture } from './test-helpers.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-06-15T12:00:00Z');
const sql = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
const draft = (extra = {}) => ({ title: 'June hands', goal_kind: 'hands', goal: 2, reward: 100, reward_kind: 'PLAY', per_player: 1, budget: 1000, ends_at: new Date(NOW + DAY).toISOString(), ...extra });

/** An empty site with a clock: `play(user, ms)` stores a hand, `run(body)` starts a campaign now. */
function site() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT, password TEXT, created_at TEXT, banned INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0, staff_role TEXT, deleted_at TEXT);
    CREATE TABLE play_rotation_bots (position INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE);
    CREATE TABLE hands (id INTEGER PRIMARY KEY AUTOINCREMENT, hand_id TEXT, players TEXT, created_at TEXT);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY, actor TEXT, action TEXT, detail TEXT);`);
  ensureHandIndex(db);
  const clock = { at: NOW }, paid = [], notes = [], runs = {};
  const engine = createCampaigns({ db, now: () => clock.at, tournamentRun: (id) => `${id}:${runs[id] ?? ''}`, notify: (userId, note) => notes.push({ userId, ...note }), pay: (userId, amount, memo, kind, reference) => {
    assert.ok(db.isTransaction, 'a reward is paid inside the transaction that counts it');
    paid.push({ userId, amount, memo, kind, reference });
  } });
  const user = (id, createdAt = NOW - 100 * DAY, extra = {}) => db.prepare('INSERT INTO users (id, login, password, created_at, banned, is_admin, staff_role, deleted_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, extra.login ?? `p${id}`, extra.password ?? 'salt:hash', sql(createdAt), extra.banned ?? 0, extra.is_admin ?? 0, extra.staff_role ?? null, extra.deleted_at ?? null);
  const play = (ids, ms) => db.prepare('INSERT INTO hands (hand_id, players, created_at) VALUES (?,?,?)').run('h', JSON.stringify([ids].flat().map((id) => ({ id }))), sql(ms));
  let count = 0;
  const run = (body) => {
    const { value, error } = parseCampaign(draft(body));
    assert.equal(error, undefined);
    const id = `c${++count}`;
    db.prepare(`INSERT INTO campaigns (id, ${CAMPAIGN_FIELDS.join(',')}, status, created_by, created_at) VALUES (?, ${CAMPAIGN_FIELDS.map(() => '?').join(',')}, 'live', 'admin', ?)`)
      .run(id, ...CAMPAIGN_FIELDS.map((field) => (field === 'starts_at' ? value.starts_at ?? new Date(clock.at).toISOString() : value[field])), new Date(clock.at).toISOString());
    engine.sweep();
    return id;
  };
  const hand = (playerIds, extra) => engine.onHand({ playerIds: [playerIds].flat(), ...extra });
  return { db, clock, paid, notes, runs, engine, user, play, run, hand };
}

test('a bot of the scheduled tournaments is not paid and not counted, whatever its password looks like', () => {
  const s = site();
  [1, 2].forEach((id) => s.user(id));
  s.db.exec('INSERT INTO play_rotation_bots VALUES (0, 2)');
  s.run({ goal_kind: 'wins', goal: 1, per_player: 5 });
  s.hand([1, 2], { winnerIds: [1, 2] });
  assert.deepEqual(s.paid.map((row) => row.userId), [1]);
  assert.equal(s.engine.reach({ audience: 'everyone', audience_days: 0, audience_players: '' }), 1);
});

test('everyone who takes part of a pot has won, and a guest or someone made staff is not paid', () => {
  const s = site();
  [1, 2, 3].forEach((id) => s.user(id));
  s.user(4, undefined, { login: 'guest_0a1b2c3d-4e5' });
  s.user(5, undefined, { login: 'guest_of_honour_xx' });
  const wins = s.run({ goal_kind: 'wins', goal: 1, per_player: 5 });
  s.hand([1, 2, 3], { winnerIds: [1, 2, 1] });
  assert.deepEqual(s.paid.map((row) => row.userId), [1, 2], 'a shared pot counts once for each winner');
  s.db.prepare("UPDATE users SET staff_role = 'support' WHERE id = 1").run();
  s.db.prepare('UPDATE users SET banned = 1 WHERE id = 2').run();
  s.hand([1, 2, 3], { winnerIds: [1, 2] });
  assert.equal(s.paid.length, 2, 'what a player became after joining counts too');
  const gift = s.run({ goal_kind: 'join' });
  assert.match(s.engine.join(gift, 4).error, /not open to your account/, 'anyone can make many guest accounts');
  assert.equal(s.engine.join(gift, 5).error, undefined, 'a chosen name that only looks like one is a player');
  assert.equal(s.engine.byId(wins).spent, 200);
});

test('what an administrator types is checked before it is stored', () => {
  const error = (extra) => parseCampaign(draft(extra)).error;
  assert.equal(error({}), undefined);
  for (const bad of [{ title: ' ' }, { reward: 0 }, { reward: 1.5 }, { reward: 'x' }, { budget: 99 }, { goal: 0 }, { per_player: 0 }, { reward_kind: 'USD' }, { goal_kind: 'deposit' }, { audience: 'all' },
    { audience: 'returning' }, { audience: 'players' }, { audience: 'players', audience_players: '1, 2 OR 1' }, { link: 'https://example.com' }, { image: '//x.example' }, { link: 'javascript:alert(1)' },
    { ends_at: 'tomorrow' }, { ends_at: '2026-06-16 12:00' }, { starts_at: new Date(NOW + 2 * DAY).toISOString() }]) assert.equal(typeof error(bad), 'string', JSON.stringify(bad));
  assert.equal(parseCampaign(draft({ audience: 'players', audience_players: '#7, 3 3' })).value.audience_players, '3,7');
  const joining = parseCampaign(draft({ goal_kind: 'join', goal: 9, per_player: 9 })).value;
  assert.deepEqual([joining.goal, joining.per_player, joining.opt_in], [1, 1, 1], 'a reward for joining is paid once, to who joins');
  const info = parseCampaign(draft({ goal_kind: 'info' })).value;
  assert.deepEqual([info.reward, info.budget, info.opt_in], [0, 0, 0]);
  assert.match(startError({ ends_at: null }, NOW), /when it ends/);
  assert.match(startError({ ends_at: new Date(NOW).toISOString() }, NOW), /future/);
  assert.match(startError({ ends_at: new Date(NOW + 400 * DAY).toISOString() }, NOW), /within/);
  assert.deepEqual(promisedAs({ reward_kind: 'PLAY' }, 5), [{ currency: 'USD', amount: 500 }]);
  assert.deepEqual(promisedAs({ reward_kind: 'TICKET' }, 5), [{ currency: 'TICKET', amount: 5 }]);
});

test('each player is paid for the goal, as often as the campaign allows', () => {
  const s = site();
  s.user(1); s.user(2);
  const id = s.run({ per_player: 2 });
  for (let i = 0; i < 9; i += 1) s.hand([1]);
  s.hand([2]);
  assert.deepEqual(s.paid.map(({ userId, amount, kind, reference }) => [userId, amount, kind, reference]), [[1, 100, 'PLAY', `campaign:${id}:1`], [1, 100, 'PLAY', `campaign:${id}:2`]]);
  assert.equal(s.notes.length, 2);
  assert.deepEqual(s.engine.visibleTo(2)[0].mine, { progress: 1, rewards: 0, paid: 0 });
  assert.deepEqual(s.engine.results(s.engine.byId(id)), { joined: 2, played: 2, rewarded: 1, rewards: 2, returned: 2, cost: 200, left: 800 });
});

test('the budget is never passed, and the campaign stops when no reward fits any more', () => {
  const s = site();
  for (let id = 1; id <= 6; id += 1) s.user(id);
  const id = s.run({ goal: 1, reward: 100, budget: 350 });
  s.hand([1, 2, 3, 4, 5, 6]);
  assert.equal(s.paid.length, 3);
  const campaign = s.engine.byId(id);
  assert.deepEqual([campaign.status, campaign.ended_reason, campaign.spent], ['ended', 'budget', 300]);
  s.hand([4]);
  assert.equal(s.paid.length, 3);
  assert.deepEqual(s.engine.visibleTo(4), []);
  const { actor, detail } = s.db.prepare("SELECT * FROM audit_log WHERE action = 'end_campaign'").get();
  assert.equal(actor, 'system');
  assert.equal(JSON.parse(detail).cost, 300);
});

test('it starts and stops on its dates, also when nobody plays', () => {
  const s = site();
  s.user(1);
  const id = s.run({ goal: 1, starts_at: new Date(NOW + 3_600_000).toISOString() });
  s.hand([1]);
  assert.deepEqual([s.paid.length, s.engine.visibleTo(1).length], [0, 0], 'not before the start');
  s.clock.at = NOW + 3_600_000;
  s.engine.sweep();
  assert.equal(s.engine.visibleTo(1).length, 1);
  s.clock.at = NOW + DAY;
  s.hand([1]);
  assert.equal(s.paid.length, 0, 'nothing is paid after the end, even before the sweep');
  s.engine.sweep();
  assert.equal(s.engine.byId(id).ended_reason, 'date');
  assert.equal(s.engine.end(id, 'stopped', 'admin'), null, 'it ends once');
});

test('a hand that ends right after the start counts, before the next sweep', () => {
  const s = site();
  s.user(1);
  const id = s.run({ goal: 2, starts_at: new Date(NOW + 60_000).toISOString() });
  s.hand(1);
  assert.equal(s.engine.byId(id).first_row, null, 'nothing counts before the start');
  s.clock.at = NOW + 61_000;
  s.hand(1);
  assert.equal(s.engine.results(s.engine.byId(id)).played, 1);
  s.hand(1);
  assert.equal(s.paid.length, 1);
});

test('the history of a campaign whose budget ran out during a hand says what its report says', () => {
  const s = site();
  [1, 2, 3].forEach((id) => s.user(id));
  const id = s.run({ goal: 1, budget: 100 });
  s.hand([1, 2, 3]);
  const campaign = s.engine.byId(id), { joined, played, rewarded, returned, cost } = s.engine.results(campaign);
  const written = s.db.prepare("SELECT detail FROM audit_log WHERE action = 'end_campaign'").all().map((row) => JSON.parse(row.detail));
  assert.equal(written.length, 1);
  assert.equal(campaign.ended_reason, 'budget');
  assert.deepEqual([joined, played, rewarded, cost], [3, 3, 1, 100]);
  assert.deepEqual([written[0].joined, written[0].played, written[0].rewarded, written[0].returned, written[0].cost], [joined, played, rewarded, returned, cost]);
});

test('a failed payment leaves nothing behind', () => {
  const s = site();
  s.user(1);
  const id = s.run({ goal: 1 });
  const broken = createCampaigns({ db: s.db, now: () => s.clock.at, pay: () => { throw new Error('wallet'); } });
  assert.throws(() => broken.onHand({ playerIds: [1] }), /wallet/);
  assert.equal(s.engine.byId(id).spent, 0);
  assert.equal(s.engine.results(s.engine.byId(id)).joined, 0);
  s.hand([1]);
  assert.equal(s.paid.length, 1);
});

test('audiences are measured at the start, and never include bots, staff or closed accounts', () => {
  const s = site();
  s.user(1, NOW - 100 * DAY); s.play(1, NOW - 40 * DAY);
  s.user(2, NOW - 100 * DAY); s.play(2, NOW - 5 * DAY);
  s.user(3, NOW - 2 * DAY);
  s.user(4, NOW - 100 * DAY);
  s.user(10, NOW - 100 * DAY, { is_admin: 1 }); s.user(11, NOW - 100 * DAY, { staff_role: 'support' });
  s.user(12, NOW - 100 * DAY, { banned: 1 }); s.user(13, NOW - 100 * DAY, { deleted_at: sql(NOW) }); s.user(14, NOW - 100 * DAY, { password: 'not-a-hash' });
  const who = (extra) => {
    const id = s.run({ goal_kind: 'join', ...extra });
    const seen = [1, 2, 3, 4, 10, 11, 12, 13, 14].filter((user) => s.engine.visibleTo(user).some((campaign) => campaign.id === id));
    assert.equal(s.engine.reach(s.engine.byId(id)), seen.length, 'the preview counts the same players');
    return seen;
  };
  assert.deepEqual(who({ audience: 'everyone' }), [1, 2, 3, 4]);
  assert.deepEqual(who({ audience: 'new', audience_days: 7 }), [3]);
  assert.deepEqual(who({ audience: 'returning', audience_days: 30 }), [1, 4]);
  assert.deepEqual(who({ audience: 'active', audience_days: 7 }), [2]);
  assert.deepEqual(who({ audience: 'players', audience_players: '2, 10, 99' }), [2]);
  assert.deepEqual([...new Set(s.engine.visibleTo(null).map((campaign) => campaign.audience))], [undefined], 'a visitor is not told who is invited');
  assert.equal(s.engine.visibleTo(null).length, 2);
  s.play(1, NOW + 1000);
  assert.equal(s.engine.visibleTo(1).length, 2, 'playing again does not undo being a returning player');
});

test('opting in is needed where the campaign says so, and joining pays once', () => {
  const s = site();
  s.user(1); s.user(2, NOW - 100 * DAY, { is_admin: 1 });
  const hands = s.run({ goal: 1, opt_in: true }), gift = s.run({ goal_kind: 'join' });
  s.hand([1]);
  assert.equal(s.paid.length, 0);
  assert.deepEqual(s.engine.join(hands, 1), { prize: null });
  s.hand([1]);
  assert.equal(s.paid.length, 1);
  assert.equal(s.engine.join(gift, 1).prize.amount, 100);
  assert.deepEqual(s.engine.join(gift, 1), { prize: null });
  assert.equal(s.paid.length, 2);
  assert.match(s.engine.join(gift, 2).error, /not open/);
  assert.match(s.engine.join('c99', 1).error, /not running/);
});

test('wins and different tournaments are counted as such', () => {
  const s = site();
  s.user(1); s.user(2);
  s.run({ title: 'wins', goal_kind: 'wins' }); s.run({ title: 'events', goal_kind: 'tournaments' });
  s.hand([1, 2], { winnerIds: [1], tournamentId: 'a' });
  s.hand([1, 2], { winnerIds: [1], tournamentId: 'a' });
  assert.deepEqual(s.paid.map((row) => [row.userId, row.memo]), [[1, 'Promotion: wins']]);
  s.hand([2], { tournamentId: 'b' });
  assert.deepEqual(s.paid.at(-1), { userId: 2, amount: 100, memo: 'Promotion: events', kind: 'PLAY', reference: 'campaign:c2:1' });
});

test('a daily tournament counts once for each day it is played', () => {
  const s = site();
  s.user(1);
  s.run({ goal_kind: 'tournaments' });
  s.hand(1, { tournamentId: 'daily' });
  s.hand(1, { tournamentId: 'daily' });
  assert.equal(s.paid.length, 0, 'two hands of one run are one tournament');
  s.runs.daily = 'day 2';
  s.hand(1, { tournamentId: 'daily' });
  assert.equal(s.paid.length, 1);
});

test('drafts are routine, starting one or raising its budget needs the password', () => {
  const needs = (route, body = {}) => needsConfirmedLogin('POST', `/api/admin/campaigns${route}`, body);
  assert.deepEqual([needs(''), needs('/preview'), needs('/c1/stop'), needs('/c1/seen')], [false, false, false, false]);
  assert.deepEqual([needs('/c1/start'), needs('/c1/extend'), needs('', { delete: true })], [true, true, true]);
});

let srv, admin, stale, player;
const post = (route, body, token = admin) => srv.post(`/api/admin/campaigns${route}`, { token, body });
const read = (work) => { const db = openFixtureDb(srv.dataDir); try { return work(db); } finally { db.close(); } };
const soon = (ms = DAY) => new Date(Date.now() + ms).toISOString();
const made = async (extra) => (await post('', draft({ ends_at: soon(), ...extra }))).data.id;

before(async () => {
  srv = await startServer({ env: { GGPOKER_ADMIN_DAILY_CHIPS: '5000' } });
  stale = (await srv.post('/api/auth/register', { body: { login: 'pc_stale', nick: 'PC stale', password: 'stale-pass1' } })).data.token;
  player = (await srv.post('/api/auth/register', { body: { login: 'pc_player', nick: 'PC player', password: 'secret12' } })).data;
  await srv.stop(); // A restart leaves this session signed in, but its password no longer counts as recent.
  srv = await startServer({ dataDir: srv.dataDir, env: { GGPOKER_ADMIN_DAILY_CHIPS: '5000' } });
  writeFixture(srv.dataDir, (db) => db.exec("UPDATE users SET is_admin = 1 WHERE login = 'pc_stale'"));
  admin = await srv.login('admin', 'admin123');
});
after(async () => { await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); });

test('only an administrator manages campaigns, and an old session cannot start one', async () => {
  assert.equal((await srv.get('/api/admin/campaigns', { token: player.token })).status, 403);
  assert.equal((await post('', draft(), player.token)).status, 403);
  const id = (await post('', draft({ ends_at: soon() }), stale)).data.id;
  assert.equal((await post(`/${id}/start`, {}, stale)).data.code, 'confirm_login');
  assert.equal((await post('', { id, delete: true })).status, 200);
});

test('a campaign runs from draft to report, and players see and join it', async () => {
  const id = await made({ title: 'Welcome gift', goal_kind: 'join', reward: 300, budget: 300 });
  assert.deepEqual((await srv.get('/api/campaigns')).data.campaigns, [], 'a draft is not public');
  const preview = (await post('/preview', draft({ goal_kind: 'join', reward: 300, budget: 300, ends_at: soon() }))).data;
  assert.equal(preview.rewards, 1);
  assert.ok(preview.players >= 1);
  assert.equal(preview.problem, null);
  assert.equal((await post(`/${id}/start`, {})).status, 200);
  assert.equal((await post(`/${id}/start`, {})).status, 409);
  assert.equal((await srv.get('/api/campaigns')).data.campaigns[0].title, 'Welcome gift');
  assert.equal((await srv.post(`/api/campaigns/${id}/join`)).status, 401);
  const before = await srv.balance(player.token);
  const note = nextSseEvent(srv.base, player.token, (event) => event.type === 'campaign_reward');
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await srv.post(`/api/campaigns/${id}/join`, { token: player.token })).data.prize.amount, 300);
  assert.equal((await note).title, 'Welcome gift');
  assert.equal(await srv.balance(player.token), before + 300 * 100);
  const listed = (await srv.get('/api/admin/campaigns', { token: admin })).data.campaigns.find((row) => row.id === id);
  assert.deepEqual([listed.status, listed.ended_reason, listed.results.cost, listed.results.joined], ['ended', 'budget', 300, 1]);
  const attention = async () => (await srv.get('/api/admin/attention', { token: admin })).data.finishedCampaigns;
  assert.equal(await attention(), 1);
  await post(`/${id}/seen`, {});
  assert.equal(await attention(), 0);
  const { events } = (await srv.get(`/api/admin/timeline?kind=campaign&id=${id}`, { token: admin })).data;
  assert.deepEqual(events.map((event) => event.action), ['end_campaign', 'start_campaign', 'save_campaign'], 'its history tells when it ran, not only its edits');
  assert.equal((await post('', { ...listed, title: 'x' })).status, 409, 'what ended stays as it was');
  assert.equal((await post('', { id, delete: true })).status, 409);
});

test('the budget counts in the daily limit when it is promised', async () => {
  const id = await made({ budget: 4000 });
  assert.equal((await post(`/${id}/start`, {})).status, 200);
  const second = await made({ budget: 1000 });
  assert.equal((await post(`/${second}/start`, {})).data.code, 'daily_limit');
  assert.equal((await post(`/${id}/extend`, { budget: 4800 })).data.code, 'daily_limit');
  assert.equal((await post(`/${id}/extend`, { budget: 4500, ends_at: soon(2 * DAY) })).status, 200);
  assert.equal((await post(`/${id}/extend`, { budget: 100 })).status, 400);
  assert.equal((await post(`/${id}/extend`, { ends_at: soon(1000) })).status, 400);
  assert.equal(read((db) => db.prepare("SELECT SUM(amount) AS n FROM admin_issued WHERE source = 'campaign'").get().n), (300 + 4500) * 100);

  await post('', { id, title: 'New name', reward: 999, budget: 9 });
  const row = read((db) => db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id));
  assert.deepEqual([row.title, row.reward, row.budget], ['New name', 100, 4500], 'after the start only the texts change');
  assert.equal((await post(`/${id}/stop`, {})).status, 200);
  assert.deepEqual(read((db) => { const { status, ended_reason, seen_at } = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id); return [status, ended_reason, Boolean(seen_at)]; }), ['ended', 'stopped', true]);
});

test('drafts have versions and are found by name', async () => {
  const id = await made({ title: 'Quokka race' });
  await post('', draft({ id, title: 'Quokka race', reward: 250, ends_at: soon() }));
  const versions = async (query = '') => (await srv.get(`/api/admin/versions?kind=campaign&id=${id}${query}`, { token: admin })).data;
  const first = (await versions()).versions.at(-1);
  assert.equal(first.event, 'created');
  const back = await versions(`&version=${first.id}`);
  assert.equal((await post('', back.save)).status, 200);
  assert.equal(read((db) => db.prepare('SELECT reward FROM campaigns WHERE id = ?').get(id).reward), 100);
  await post('', { id, delete: true });
  const again = await versions(`&version=${first.id}`);
  assert.equal((await post('', again.save)).data.id, id, 'a deleted draft comes back under its own ID');
  const found = (await srv.get('/api/admin/find?q=quokka', { token: admin })).data.results;
  assert.ok(found.some((item) => item.kind === 'campaign' && item.id === id));
});
