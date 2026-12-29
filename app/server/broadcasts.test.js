// SPDX-License-Identifier: AGPL-3.0-only
// One message to many players: who gets it, in which language, only once, and how it is stopped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { LANGUAGES, createBroadcasts, textFor } from './broadcasts.js';
import { createCampaigns } from './campaigns.js';
import { ensureHandIndex } from './admin-hands.js';

const START = Date.parse('2026-12-28T12:00:00.000Z');
const ADMIN = { id: 1, login: 'admin', nick: 'Host' };
const PLAYERS = 450; // More than two steps.

function setup(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT, nick TEXT, password TEXT, banned INTEGER DEFAULT 0, chat_muted INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0, staff_role TEXT, deleted_at TEXT, created_at TEXT);
    CREATE TABLE play_rotation_bots (position INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE); INSERT INTO play_rotation_bots VALUES (0, 5);
    CREATE TABLE user_settings (user_id INTEGER PRIMARY KEY, json TEXT);
    CREATE TABLE direct_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER, to_id INTEGER, body TEXT, read_at TEXT);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT);
    CREATE TABLE hands (id INTEGER PRIMARY KEY, hand_id TEXT, players TEXT, created_at TEXT);`);
  ensureHandIndex(db);
  const add = db.prepare("INSERT INTO users (id, login, nick, password, is_admin, staff_role, banned, created_at) VALUES (?,?,?,?,?,?,?,'2026-01-01 00:00:00')");
  add.run(1, 'admin', 'Host', 'a:b', 1, null, 0);
  add.run(2, 'helper', 'Helper', 'a:b', 0, 'support', 0);
  add.run(3, 'banned', 'Banned', 'a:b', 0, null, 1);
  add.run(4, 'bot', 'Bot', 'none', 0, null, 0);
  add.run(5, 'old bot', 'OldBot', 'a:b', 0, null, 0);
  for (let id = 10; id < 10 + PLAYERS; id += 1) add.run(id, `p${id}`, `P${id}`, 'a:b', 0, null, 0);
  const language = (id, code) => db.prepare('INSERT INTO user_settings VALUES (?, ?)').run(id, JSON.stringify({ values: { 'ggpoker.language': code } }));
  language(10, 'ro'); language(11, 'de'); db.prepare("INSERT INTO user_settings VALUES (12, 'not json')").run();
  let time = START;
  const actor = { ...ADMIN }, told = [];
  const make = () => createBroadcasts({
    db, now: () => time, notify: (id, event) => told.push([id, event]), readBody: async (req) => req.body, requireAdmin: () => actor,
    json: (res, status, data) => Object.assign(res, { status, data }), campaigns: createCampaigns({ db, pay() {}, tournamentRun: () => '', now: () => time }),
  });
  let service = make();
  const call = async (path = '', body) => { const res = {}; await service.handle({ method: body ? 'POST' : 'GET', body }, res, { pathname: `/api/admin/messages${path}` }); return res; };
  const draft = async (extra) => (await call('', { title: 'Hello', texts: { en: 'Hi', ro: 'Salut' }, audience: 'everyone', ...extra })).data.id;
  return { db, actor, told, call, draft, sweep: () => service.sweep(), restart: () => { service = make(); }, later: (ms) => { time += ms; }, first: async () => (await call()).data.messages[0] };
}
const bodyTo = (db, id) => db.prepare('SELECT body FROM direct_messages WHERE to_id = ?').all(id).map((row) => row.body);

test('everyone gets it once, in their language, across steps and a restart', async (t) => {
  const { db, call, draft, sweep, restart, first, told } = setup(t);
  const id = await draft();
  assert.equal((await call('/preview', { audience: 'everyone' })).data.players, PLAYERS);
  assert.equal((await call(`/${id}/send`, {})).status, 200);
  assert.equal((await first()).status, 'sending');
  restart(); sweep(); sweep(); sweep(); sweep();
  const done = await first();
  assert.deepEqual([done.status, done.delivered, done.read], ['sent', PLAYERS, 0]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, PLAYERS);
  assert.deepEqual([bodyTo(db, 10), bodyTo(db, 11), bodyTo(db, 12)], [['Salut'], ['Hi'], ['Hi']]);
  for (const id of [1, 2, 3, 4, 5]) assert.deepEqual(bodyTo(db, id), [], `account ${id}`);
  assert.equal(told.length, PLAYERS);
  db.prepare("UPDATE direct_messages SET read_at = 'now' WHERE to_id < 13").run();
  assert.equal((await first()).read, 3);
  assert.equal((await call(`/${id}/send`, {})).status, 409);
});

test('a scheduled message waits, can be taken back, and is stopped when its sender leaves', async (t) => {
  const { db, call, draft, sweep, later, first } = setup(t);
  const id = await draft();
  assert.equal((await call(`/${id}/send`, { send_at: new Date(START + 3_600_000).toISOString() })).status, 200);
  sweep();
  assert.equal((await first()).status, 'scheduled');
  assert.equal((await call(`/${id}/stop`, {})).status, 200);
  assert.equal((await first()).status, 'draft');
  await call(`/${id}/send`, { send_at: new Date(START + 3_600_000).toISOString() });
  db.prepare('UPDATE users SET is_admin = 0 WHERE id = 1').run();
  later(3_600_001); sweep();
  assert.equal((await first()).status, 'stopped');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, 0);
});

test('stopping while it goes out leaves the rest without it', async (t) => {
  const { db, call, draft, sweep, first } = setup(t);
  const id = await draft();
  await call(`/${id}/send`, {});
  assert.equal((await call(`/${id}/stop`, {})).status, 200);
  sweep();
  const { status, delivered } = await first();
  assert.equal(status, 'stopped');
  assert.ok(delivered > 0 && delivered < PLAYERS);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, delivered);
});

test('who joins while it goes out does not get it, and a muted sender stops it', async (t) => {
  const { db, call, draft, sweep, first } = setup(t);
  await call(`/${await draft()}/send`, {});
  db.exec("INSERT INTO users (id, login, nick, password, created_at) VALUES (5000, 'late', 'Late', 'a:b', '2026-12-28 12:00:01')");
  sweep(); sweep(); sweep();
  assert.equal((await first()).status, 'sent');
  assert.deepEqual(bodyTo(db, 5000), []);
  await call(`/${await draft()}/send`, {});
  db.exec('UPDATE users SET chat_muted = 1 WHERE id = 1');
  sweep();
  const { status, delivered } = await first();
  assert.equal(status, 'stopped');
  assert.ok(delivered < PLAYERS);
});

test('a time that has passed is refused instead of sending at once', async (t) => {
  const { db, call, draft } = setup(t);
  const id = await draft();
  assert.equal((await call(`/${id}/send`, { send_at: new Date(START - 86_400_000).toISOString() })).status, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, 0);
  assert.equal((await call(`/${id}/send`, { send_at: new Date(START - 60_000).toISOString() })).status, 200, 'this very minute');
});

test('listed players only, and what cannot be sent is refused with a reason', async (t) => {
  const { db, actor, call, draft } = setup(t);
  const id = await draft({ audience: 'players', audience_players: '10, 2, 12' });
  await call(`/${id}/send`, {});
  assert.deepEqual(db.prepare('SELECT to_id FROM direct_messages').all().map((row) => row.to_id), [10, 12]);
  for (const bad of [{ title: '' }, { texts: { ro: 'Salut' } }, { texts: { en: 'x'.repeat(501) } }, { audience: 'nobody' }, { audience: 'players', audience_players: '' }]) {
    const res = await call('', { title: 'Hello', texts: { en: 'Hi' }, audience: 'everyone', ...bad });
    assert.equal(res.status, 400, JSON.stringify(bad)); assert.ok(res.data.error);
  }
  const next = await draft();
  assert.equal((await call(`/${next}/send`, { send_at: new Date(START + 90 * 86_400_000).toISOString() })).status, 400);
  assert.equal((await call(`/${id}/stop`, {})).status, 409);
  assert.equal((await call('/999/send', {})).status, 404);
  actor.chat_muted = 1;
  assert.equal((await call(`/${next}/send`, {})).status, 403);
  assert.equal((await call('', { id: next, delete: true })).status, 200);
  assert.equal((await call('', { id, delete: true })).status, 409);
});

test('the languages are those of the app', () => {
  const [, list] = /LANGS: \{ code: string; label: string \}\[\] = \[([\s\S]*?)\];/.exec(readFileSync(new URL('../src/lib/i18n.tsx', import.meta.url), 'utf8'));
  assert.deepEqual([...list.matchAll(/code: '([^']+)'/g)].map(([, code]) => code), LANGUAGES);
  assert.equal(textFor({ en: 'a', 'pt-br': 'b' }, 'PT-BR'), 'b');
});
