import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, sleep } from './test-helpers.js';
import { normalizeStartupGrace, startupDeadline, startupHoldConfigured, startupHoldReleased } from './startup-grace.js';
import { existsSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('startup grace normalization is finite, defaulted, and capped', () => {
  assert.equal(normalizeStartupGrace(undefined), 0);
  assert.equal(normalizeStartupGrace('not-a-number'), 0);
  assert.equal(normalizeStartupGrace(-1), 0);
  assert.equal(normalizeStartupGrace(1500), 1500);
  assert.equal(normalizeStartupGrace(999999), 30000);
  assert.equal(startupDeadline(100, 200), 300);
  assert.equal(startupHoldConfigured(''), false);
  assert.equal(startupHoldConfigured('/tmp/release'), true);
  assert.equal(startupHoldReleased({ now: 100, deadline: 200, holdConfigured: true, fileExists: true }), false);
  assert.equal(startupHoldReleased({ now: 201, deadline: 200, holdConfigured: true, fileExists: true }), true);
  assert.equal(startupHoldReleased({ now: 999, deadline: 200, holdConfigured: true, fileExists: false, released: true }), true);
});

test('startup hold file keeps maintenance fail-closed until released and latches after deletion', async () => {
  const hold = join(tmpdir(), `dangg-startup-hold-${process.pid}`);
  rmSync(hold, { force: true });
  const server = await startServer({ env: { GGPOKER_TOURNEY_STARTUP_GRACE_MS: '300', GGPOKER_TOURNEY_STARTUP_HOLD_FILE: hold, GGPOKER_SHOWCASE_TOURNAMENTS: '0' } });
  try {
    await sleep(600);
    let health = await server.get('/healthz');
    assert.equal(health.data.maintenance, true);
    assert.equal(health.data.startupAwaitingRelease, true);
    const blocked = await server.post('/api/auth/register', { body: { login: `hold${Date.now()}`, nick: 'Hold', password: 'disposable' } });
    assert.equal(blocked.status, 503);
    writeFileSync(hold, 'released\n');
    for (let i = 0; i < 10; i++) { await sleep(100); health = await server.get('/healthz'); if (!health.data.maintenance) break; }
    assert.equal(health.data.maintenance, false);
    assert.equal(health.data.startupAwaitingRelease, false);
    rmSync(hold, { force: true });
    health = await server.get('/healthz');
    assert.equal(health.data.maintenance, false);
    assert.equal(health.data.startupAwaitingRelease, false);
    assert.equal(existsSync(hold), false);
  } finally { await server.stop(); rmSync(hold, { force: true }); }
});

test('opt-in startup grace keeps health readable, blocks writes, then resumes HTTP', async () => {
  const server = await startServer({ env: { GGPOKER_TOURNEY_STARTUP_GRACE_MS: '2000', GGPOKER_SHOWCASE_TOURNAMENTS: '0' } });
  try {
    const health = await server.get('/healthz');
    assert.equal(health.status, 200);
    assert.equal(health.data.maintenance, true);
    assert.ok(Date.parse(health.data.startupReadyAt) > Date.now());
    const blocked = await server.post('/api/auth/register', { body: { login: `grace${Date.now()}`, nick: 'Grace', password: 'disposable' } });
    assert.equal(blocked.status, 503);
    assert.ok(Number(blocked.headers.get('retry-after')) >= 1);
    await sleep(2300);
    const ready = await server.get('/healthz');
    assert.equal(ready.data.maintenance, false);
    const account = await server.post('/api/auth/register', { body: { login: `grace${Date.now()}`, nick: 'Grace', password: 'disposable' } });
    assert.equal(account.status, 200);
  } finally { await server.stop(); }
});

test('authenticated WebSocket mutations are rejected during grace', async () => {
  const first = await startServer({ env: { GGPOKER_SHOWCASE_TOURNAMENTS: '0' } });
  let token, tableId, second;
  try {
    const account = await first.post('/api/auth/register', { body: { login: `wsgrace${Date.now()}`, nick: 'WS Grace', password: 'disposable' } });
    token = account.data.token;
    const hosted = await first.post('/api/tables/host', { token, body: { name: 'WS Grace', game: 'holdem', seats: 2, sb: 1, bb: 2, min_buyin: 40, max_buyin: 100 } });
    assert.equal(hosted.status, 200); tableId = hosted.data.id;
  } finally { await first.stop(); }
  second = await startServer({ dataDir: first.dataDir, env: { GGPOKER_TOURNEY_STARTUP_GRACE_MS: '2000', GGPOKER_SHOWCASE_TOURNAMENTS: '0' } });
  try {
    const ws = second.socket(token); await ws.opened;
    ws.send({ type: 'join_table', tableId, buyin: 40, seat: 0 });
    const msg = await ws.nextType('error'); assert.match(msg.error, /starting|reconnect/i);
    await sleep(2300);
    ws.send({ type: 'join_table', tableId, observe: true });
    assert.equal((await ws.nextType('joined')).tableId, tableId);
    await ws.close();
  } finally { await second.stop(); }
});
