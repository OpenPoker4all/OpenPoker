import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { negotiateEncoding, isCompressible, staticCacheControl, FINISHED_LIST_WINDOW_MS, keepInTournamentList, compressBodyAsync } from './http-performance.js';
import { startServer } from './test-helpers.js';

test('the response encoding prefers brotli, then gzip, and honours q=0', () => {
  assert.equal(negotiateEncoding('gzip, deflate, br'), 'br');
  assert.equal(negotiateEncoding('gzip'), 'gzip');
  assert.equal(negotiateEncoding('br;q=0, gzip'), 'gzip');
  assert.equal(negotiateEncoding('identity'), null);
  assert.equal(negotiateEncoding(undefined), null);
});

test('text, JSON, JavaScript and SVG compress; images, audio and fonts do not', () => {
  for (const type of ['application/json; charset=utf-8', 'text/javascript; charset=utf-8', 'text/css; charset=utf-8', 'text/html; charset=utf-8', 'image/svg+xml', 'application/manifest+json; charset=utf-8']) assert.equal(isCompressible(type), true, type);
  for (const type of ['image/png', 'image/webp', 'audio/mpeg', 'font/woff2', 'application/octet-stream']) assert.equal(isCompressible(type), false, type);
});

test('content-hashed build assets are cached for a year; HTML and the service worker never', () => {
  assert.equal(staticCacheControl('/app/dist/assets/index-CsKXXLXe.js'), 'public, max-age=31536000, immutable');
  assert.equal(staticCacheControl('/app/dist/assets/index-Czm2luWP.css'), 'public, max-age=31536000, immutable');
  assert.equal(staticCacheControl('/app/public/assets/brand/logo.png'), 'public, max-age=3600');
  assert.equal(staticCacheControl('/app/dist/index.html'), 'no-store');
  assert.equal(staticCacheControl('/app/dist/sw.js'), 'no-store');
});

test('the public list drops finished events that started over two days ago, unless the player entered them', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const old = new Date(now - FINISHED_LIST_WINDOW_MS - 60_000).toISOString();
  const recent = new Date(now - 60 * 60_000).toISOString();
  const none = new Set();
  assert.equal(keepInTournamentList({ id: 'a', status: 'completed', start_at: old }, now, none), false);
  assert.equal(keepInTournamentList({ id: 'b', status: 'cancelled', start_at: old }, now, none), false);
  assert.equal(keepInTournamentList({ id: 'c', status: 'completed', start_at: recent }, now, none), true);
  const yesterday = new Date(now - 24 * 60 * 60_000 - 5 * 60_000).toISOString();
  assert.equal(keepInTournamentList({ id: 'y', status: 'completed', start_at: yesterday }, now, none), true, "yesterday's results stay listed");
  assert.equal(keepInTournamentList({ id: 'd', status: 'registering', start_at: old }, now, none), true, 'open events always stay');
  assert.equal(keepInTournamentList({ id: 'e', status: 'running', start_at: old }, now, none), true);
  assert.equal(keepInTournamentList({ id: 'f', status: 'completed', start_at: old }, now, new Set(['f'])), true, 'an event the player entered stays');
});

function rawGet(base, path, headers) {
  return new Promise((resolve, reject) => {
    http.get(base + path, { headers }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

test('the live server compresses JSON and trims old finished events from /api/tournaments', async () => {
  const srv = await startServer();
  try {
    const db = new DatabaseSync(`${srv.dataDir}/ggpoker.db`);
    db.exec('PRAGMA busy_timeout=5000');
    const old = new Date(Date.now() - 4 * 86_400_000).toISOString();
    const recent = new Date(Date.now() - 3_600_000).toISOString();
    const insert = db.prepare("INSERT INTO tournaments(id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,enabled) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)");
    insert.run('perf-old-done', 'Old done', 'holdem', 0, 0, 0, old, 'completed', 9, 2, 1000, 5, 0);
    insert.run('perf-recent-done', 'Recent done', 'holdem', 0, 0, 0, recent, 'completed', 9, 2, 1000, 5, 0);
    db.close();
    const plain = await rawGet(srv.base, '/api/tournaments', {});
    assert.equal(plain.headers['content-encoding'], undefined, 'no encoding without Accept-Encoding');
    const ids = JSON.parse(plain.body).tournaments.map((t) => t.id);
    assert.ok(!ids.includes('perf-old-done'), 'an event finished days ago is not sent');
    assert.ok(ids.includes('perf-recent-done'), 'a recent result is still listed');
    const gz = await rawGet(srv.base, '/api/tournaments', { 'accept-encoding': 'gzip' });
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.match(String(gz.headers.vary), /accept-encoding/i);
    assert.deepEqual(JSON.parse(zlib.gunzipSync(gz.body)), JSON.parse(plain.body));
    const br = await rawGet(srv.base, '/api/tournaments', { 'accept-encoding': 'br, gzip' });
    assert.equal(br.headers['content-encoding'], 'br');
    assert.deepEqual(JSON.parse(zlib.brotliDecompressSync(br.body)), JSON.parse(plain.body));
  } finally { await srv.stop(); }
});

test('a player still finds an old event they entered after the server cleared its registrations', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const player = (await srv.post('/api/auth/register', { body: { login: 'perf_history', nick: 'History', password: 'secret12' } })).data.token;
    const db = new DatabaseSync(`${srv.dataDir}/ggpoker.db`);
    db.exec('PRAGMA busy_timeout=5000');
    db.prepare("INSERT INTO tournaments(id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,enabled) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)")
      .run('perf-entered', 'Entered long ago', 'holdem', 0, 0, 0, new Date(Date.now() + 3_600_000).toISOString(), 'registering', 9, 0, 1000, 5, 0);
    const reg = await srv.post('/api/tournaments/perf-entered/register', { token: player, body: {} });
    assert.equal(reg.status, 200, JSON.stringify(reg.data));
    // The event ran days ago and finished: completion deletes every remaining registration.
    db.prepare("UPDATE tournaments SET status='completed', start_at=? WHERE id='perf-entered'").run(new Date(Date.now() - 4 * 86_400_000).toISOString());
    db.prepare("DELETE FROM tourney_regs WHERE tournament_id='perf-entered'").run();
    db.close();
    const mine = (await srv.get('/api/tournaments', { token: player })).data.tournaments.map((t) => t.id);
    assert.ok(mine.includes('perf-entered'), 'the entrant still sees the event');
    const anyone = (await srv.get('/api/tournaments', { token: admin })).data.tournaments.map((t) => t.id);
    assert.ok(!anyone.includes('perf-entered'), 'someone who never entered does not');
  } finally { await srv.stop(); }
});

test('a static text file is served plain while its compressed copy builds, then compressed', async () => {
  const srv = await startServer();
  try {
    const first = await rawGet(srv.base, '/assets/slots/seven-samurai.svg', { 'accept-encoding': 'br' });
    assert.equal(first.status, 200);
    assert.ok(first.body.length > 1024, 'the fixture is large enough to compress');
    let later = first;
    for (let i = 0; i < 40 && later.headers['content-encoding'] !== 'br'; i++) {
      await new Promise((r) => setTimeout(r, 100));
      later = await rawGet(srv.base, '/assets/slots/seven-samurai.svg', { 'accept-encoding': 'br' });
    }
    assert.equal(later.headers['content-encoding'], 'br');
    assert.equal(zlib.brotliDecompressSync(later.body).toString(), (await rawGet(srv.base, '/assets/slots/seven-samurai.svg', {})).body.toString());
  } finally { await srv.stop(); }
});

test('many compressions at once all finish correctly, and one that fails does not hold up the rest', async () => {
  const bodies = Array.from({ length: 100 }, (_, i) => Buffer.from(`lobby ${i} `.repeat(4000)));
  const bad = Array.from({ length: 5 }, () => compressBodyAsync({ length: 1 }, 'br').then(() => 'fulfilled', () => 'rejected'));
  const packed = await Promise.all(bodies.map((body, i) => compressBodyAsync(body, i % 2 ? 'br' : 'gzip')));
  packed.forEach((data, i) => assert.ok((i % 2 ? zlib.brotliDecompressSync(data) : zlib.gunzipSync(data)).equals(bodies[i])));
  assert.deepEqual(await Promise.all(bad), Array(5).fill('rejected'));
  assert.ok((await compressBodyAsync(bodies[0], 'br')).length > 0);
});
