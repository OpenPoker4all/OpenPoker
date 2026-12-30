// What one player or one network may ask of the server, and what it keeps for them.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import WebSocket, { WebSocketServer } from 'ws';
import { openFixtureDb, startServer, writeFixture } from './test-helpers.js';
import { createRequestBudget, REQUESTS_PER_CLIENT, STREAMS_PER_USER } from './request-limits.js';
import { dropSlowReaders } from './websocket-heartbeat.js';
import { createPlayerNotes, NOTES_PER_PLAYER } from './player-notes.js';
import { createWorldBridge, MAX_CLAIMS_PER_USER } from './world-bridge.js';

let srv;
before(async () => { srv = await startServer({ env: { GGPOKER_TRUST_PROXY: '1', GGPOKER_TRUSTED_PROXY_IPS: '127.0.0.1' } }); });
after(async () => { await srv.stop(); });

let accounts = 0;
/** A new account behind the proxy, each from its own network. */
async function player(name) {
  const headers = { 'x-forwarded-for': `203.0.113.${++accounts}` };
  const { status, data } = await srv.post('/api/auth/register', { body: { login: name, nick: name, password: 'secret12' }, headers });
  assert.equal(status, 200);
  return { ...data.user, token: data.token, headers };
}
const openStream = async ({ token, headers }) => {
  const controller = new AbortController();
  const res = await fetch(`${srv.base}/api/notifications/stream`, { headers: { ...headers, authorization: `Bearer ${token}` }, signal: controller.signal });
  return { status: res.status, close: () => controller.abort(), res };
};

test('the request budget: a signed-in player is counted apart from their network, up to the network ceiling', () => {
  let at = 0;
  const budget = createRequestBudget({ perClient: 2, perNetwork: 6, now: () => at });
  const visitor = () => null;
  assert.deepEqual([1, 2, 3].map(() => budget.spend('a', visitor) > 0), [false, false, true]);
  assert.equal(budget.spend('b', visitor), 0, 'another network is untouched');
  assert.deepEqual([1, 2, 3].map(() => budget.spend('a', () => 7) > 0), [false, false, true]);
  assert.equal(budget.spend('a', () => assert.fail('looked up past the ceiling')) > 0, true, 'the network ceiling');
  assert.equal(budget.spend('c', () => 7) > 0, true, 'a player cannot start over from another network');
  at = 10_000;
  assert.equal(budget.spend('a', () => 7), 0, 'a new window starts clean');
});

test('a flood of API requests is refused, while others and the health check go on', async () => {
  const headers = { 'x-forwarded-for': '198.51.100.1' };
  const statuses = [];
  for (let i = 0; i < REQUESTS_PER_CLIENT + 20; i += 20) {
    statuses.push(...await Promise.all(Array.from({ length: 20 }, () => srv.get('/api/organizers', { headers }).then((r) => r.status))));
  }
  assert.ok(statuses.includes(429));
  assert.ok(statuses.filter((status) => status === 200).length >= REQUESTS_PER_CLIENT);
  const refused = await srv.get('/api/organizers', { headers });
  if (refused.status === 429) assert.ok(Number(refused.headers.get('retry-after')) >= 1);
  assert.equal((await srv.get('/api/organizers', { headers: { 'x-forwarded-for': '198.51.100.2' } })).status, 200);
  assert.equal((await srv.get('/healthz', { headers })).status, 200);
});

test('one player may hold only so many notification streams, and closing one makes room', async () => {
  const u = await player('streamer');
  const streams = [];
  for (let i = 0; i < STREAMS_PER_USER; i++) streams.push(await openStream(u));
  assert.ok(streams.every((s) => s.status === 200));
  assert.equal((await openStream(u)).status, 429);
  streams.pop().close();
  let again;
  for (let i = 0; i < 40 && again?.status !== 200; i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    again = await openStream(u);
  }
  assert.equal(again.status, 200);
  for (const s of [...streams, again]) s.close();
});

test('a banned account gets no notification stream', async () => {
  const u = await player('banned_reader');
  writeFixture(srv.dataDir, (db) => db.prepare('UPDATE users SET banned = 1 WHERE id = ?').run(u.id));
  assert.equal((await openStream(u)).status, 403);
});

test('a socket that stops reading is closed, and one that reads is kept', { timeout: 10_000 }, async (t) => {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(wss, 'listening');
  dropSlowReaders(wss, { intervalMs: 20 });
  t.after(() => { for (const ws of wss.clients) ws.terminate(); wss.close(); });
  const connect = async () => {
    const accepted = once(wss, 'connection');
    const client = new WebSocket(`ws://127.0.0.1:${wss.address().port}`);
    client.on('error', () => {});
    t.after(() => client.terminate());
    const [server] = await accepted;
    if (client.readyState !== WebSocket.OPEN) await once(client, 'open');
    return { client, server };
  };
  const reading = await connect(), stuck = await connect();
  stuck.client.pause();
  const closed = once(stuck.server, 'close');
  const chunk = 'x'.repeat(64 * 1024);
  for (let i = 0; i < 400; i++) {
    stuck.server.send(chunk);
    if (i < 100) await new Promise((resolve) => reading.server.send(chunk, resolve));
  }
  await closed;
  assert.equal(reading.server.readyState, WebSocket.OPEN);
});

test('friend requests: no account ID in the list, no repeat notice, none to a locked account, and a limit', async () => {
  const [a, b, locked] = [await player('friend_a'), await player('friend_b'), await player('friend_locked')];
  writeFixture(srv.dataDir, (db) => db.prepare('UPDATE users SET banned = 1 WHERE id = ?').run(locked.id));
  const ask = (from, nick) => srv.post('/api/friends/requests', { ...from, body: { nick } });
  assert.equal((await ask(a, 'friend_locked')).status, 404);

  const stream = await openStream(b);
  const reader = stream.res.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.equal((await ask(a, 'friend_b')).data.requested, true);
  assert.equal((await ask(a, 'friend_b')).data.requested, true, 'asking again is not an error');
  assert.equal((await srv.post('/api/messages', { ...a, body: { peerId: b.id, message: 'done' } })).status, 200);
  let seen = '';
  while (!seen.includes('"dm"')) seen += (await reader.read()).value;
  stream.close();
  assert.equal(seen.split('"type":"friend"').length - 1, 1, 'announced once');

  assert.equal((await ask(b, 'friend_a')).data.accepted, true);
  const { friends } = (await srv.get('/api/friends', a)).data;
  assert.equal(friends[0].nick, 'friend_b');
  assert.equal('login' in friends[0], false);

  const flood = [];
  for (let i = 0; i < 20; i++) flood.push((await ask(a, 'nobody_here')).status);
  assert.equal(flood.at(-1), 429);
});

test('old notification marks are dropped; the recent ones stay', async () => {
  const u = await player('marker');
  const mark = (keys) => srv.post('/api/notifications/read', { ...u, body: { keys } });
  for (let batch = 0; batch < 12; batch++) assert.equal((await mark(Array.from({ length: 50 }, (_, i) => `k:${batch * 50 + i}`))).status, 200);
  const db = openFixtureDb(srv.dataDir);
  try {
    const keys = db.prepare('SELECT item_key FROM notification_reads WHERE user_id = ?').all(u.id).map((r) => r.item_key);
    assert.equal(keys.length, 500);
    assert.ok(keys.includes('k:599') && keys.includes('k:100') && !keys.includes('k:99'));
  } finally { db.close(); }
});

test('player notes and saved visits stop at their limit, and existing ones can still change', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, nick TEXT, deleted_at TEXT); INSERT INTO users (id, nick) VALUES (1, 'me');
    CREATE TABLE player_notes (user_id INTEGER, target TEXT, note TEXT, color TEXT, updated_at TEXT, PRIMARY KEY (user_id, target))`);
  const notes = createPlayerNotes(db, { findSeated: () => null });
  for (let i = 0; i < NOTES_PER_PLAYER; i++) assert.equal(notes.save(1, { target: `p${i}` }, 'tight', 'c1').ok, true);
  assert.equal(notes.save(1, { target: 'one more' }, 'loose', 'c1').ok, false);
  assert.equal(notes.save(1, { target: 'p0' }, 'loose', 'c1').ok, true);

  const world = createWorldBridge({ db, worldOrigin: () => 'https://world.example' });
  const claim = (i) => world.createClaim({ userId: 1, kind: 'club_salon', sourceId: String(i) });
  for (let i = 0; i < MAX_CLAIMS_PER_USER; i++) claim(i);
  assert.throws(() => claim('more'), { status: 429 });
  assert.equal(claim(0).replayed, true);
});

test('a JSON null body is answered as a bad request, not a server error', async () => {
  const u = await player('null_body');
  const res = await fetch(`${srv.base}/api/cashier/deposit`, {
    method: 'POST', body: 'null', headers: { ...u.headers, authorization: `Bearer ${u.token}`, 'content-type': 'application/json' },
  });
  assert.equal(res.status, 400);
});
