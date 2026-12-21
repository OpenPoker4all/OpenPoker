// "Cancel & refund" refunds whoever is entered when the request arrives. A house event comes back to
// registration under the same id with a new start time, so the Admin page names the run it showed:
// a run that started over since then is not cancelled and nobody in it is refunded.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { startServer, writeFixture } from './test-helpers.js';

const HOUR_MS = 3_600_000;
const EVENT = 'reviewed-run';
const HELD = 'held-open-cancel';
const WAIT_FOR_ANSWER_MS = 10_000;

/**
 * Sends the cancel's headers and asks the server to say when it wants the body (Expect: 100-continue).
 * The server says so as it hands the request to its handler, so `whileHeld` runs with the request taken
 * and its body unsent. `answeredBeforeBody` tells which side of the body the answer came from.
 */
function cancelHoldingBody(srv, token, id, body, whileHeld) {
  return new Promise((resolve, reject) => {
    const text = JSON.stringify(body);
    let bodySent = false;
    let answeredBeforeBody = false;
    let markAnswered;
    const answered = new Promise((done) => { markAnswered = done; });
    const request = http.request(`${srv.base}/api/admin/tournaments/${id}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'content-length': Buffer.byteLength(text), expect: '100-continue' },
    }, (response) => {
      answeredBeforeBody = !bodySent;
      markAnswered();
      let answer = '';
      response.on('data', (chunk) => { answer += chunk; });
      response.on('end', () => { request.destroy(); resolve({ status: response.statusCode, data: JSON.parse(answer), answeredBeforeBody }); });
    });
    request.on('error', reject);
    request.on('continue', async () => {
      try {
        await whileHeld(answered);
        if (answeredBeforeBody) return;
        bodySent = true;
        request.end(text);
      } catch (error) { request.destroy(); reject(error); }
    });
  });
}

test('an admin cancel that names an earlier run of the event is refused, and nobody is refunded', { timeout: 60000 }, async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: EVENT, name: 'Reviewed run', mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 0, status: 'registering', max_players: 9,
      starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1, start_at: new Date(Date.now() + HOUR_MS).toISOString(),
    } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const event = () => writeFixture(srv.dataDir, (db) => ({ ...db.prepare('SELECT status, start_at FROM tournaments WHERE id = ?').get(EVENT) }));
    const reviewed = event().start_at;

    // The run the admin looked at is over; the event is open again for its next start, with a new entrant.
    const next = new Date(Date.now() + 25 * HOUR_MS).toISOString();
    writeFixture(srv.dataDir, (db) => db.prepare('UPDATE tournaments SET start_at = ? WHERE id = ?').run(next, EVENT));
    const player = (await srv.post('/api/auth/register', { body: { login: 'reviewed_run_1', nick: 'Reviewed 1', password: 'secret12' } })).data;
    const chips = async () => (await srv.get('/api/me', { token: player.token })).data.user.play_chips;
    const before = await chips();
    assert.equal((await srv.post(`/api/tournaments/${EVENT}/register`, { token: player.token })).status, 200);
    const paid = await chips();
    assert.ok(paid < before, 'the entry was paid for');

    const stale = await srv.post(`/api/admin/tournaments/${EVENT}/cancel`, { token: admin, body: { startAt: reviewed } });
    assert.equal(stale.status, 409, JSON.stringify(stale.data));
    assert.equal(stale.data.code, 'event_changed');
    assert.deepEqual(event(), { status: 'registering', start_at: next }, 'the new run is still open');
    assert.equal(await chips(), paid, 'its entrant was not refunded');

    // Naming the run that is open now cancels it and refunds the entry.
    const current = await srv.post(`/api/admin/tournaments/${EVENT}/cancel`, { token: admin, body: { startAt: next } });
    assert.equal(current.status, 200, JSON.stringify(current.data));
    assert.notEqual(event().status, 'registering', 'the run is closed');
    assert.equal(await chips(), before, 'the entry came back');
  } finally { await srv.stop(); }
});

test('an admin who is signed out while the cancel request is still arriving cancels nothing', { timeout: 60000 }, async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const startAt = new Date(Date.now() + HOUR_MS).toISOString();
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: HELD, name: 'Held open', mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 0, status: 'registering', max_players: 9,
      starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1, start_at: startAt,
    } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const player = (await srv.post('/api/auth/register', { body: { login: 'held_open_1', nick: 'Held 1', password: 'secret12' } })).data;
    const chips = async () => (await srv.get('/api/me', { token: player.token })).data.user.play_chips;
    assert.equal((await srv.post(`/api/tournaments/${HELD}/register`, { token: player.token })).status, 200);
    const paid = await chips();
    const status = () => writeFixture(srv.dataDir, (db) => db.prepare('SELECT status FROM tournaments WHERE id = ?').get(HELD).status);

    // The server has taken the request with a valid session and waits for its body when the session ends.
    const answer = await cancelHoldingBody(srv, admin, HELD, { startAt }, async () => {
      assert.equal((await srv.post('/api/auth/logout', { token: admin })).status, 200);
      // One more full exchange with the server: a refusal by the first check would have arrived by now.
      assert.equal((await srv.get('/healthz')).status, 200);
    });
    assert.equal(answer.answeredBeforeBody, false, 'the first check let the request in: the server was still waiting for its body');
    assert.equal(answer.status, 401, JSON.stringify(answer.data));
    assert.equal(status(), 'registering', 'the event is still open');
    assert.equal(await chips(), paid, 'its entrant was not refunded');
  } finally { await srv.stop(); }
});

test('a caller with no admin authority is refused before the body of the cancel is sent', { timeout: 60000 }, async () => {
  const srv = await startServer();
  try {
    const player = (await srv.post('/api/auth/register', { body: { login: 'no_authority_1', nick: 'No authority', password: 'secret12' } })).data;
    // The body is held back until the server answers. This is the answer the test above must not get.
    const answer = await cancelHoldingBody(srv, player.token, HELD, { startAt: 'never read' }, (answered) => Promise.race([
      answered, new Promise((resolve) => setTimeout(resolve, WAIT_FOR_ANSWER_MS)),
    ]));
    assert.equal(answer.status, 403, JSON.stringify(answer.data));
    assert.equal(answer.answeredBeforeBody, true, 'the first check answers without waiting for the body');
  } finally { await srv.stop(); }
});

test('a cancel whose body is the JSON value null is read as a cancel that names no run', { timeout: 60000 }, async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const answer = await fetch(`${srv.base}/api/admin/tournaments/no-such-event/cancel`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${admin}` }, body: 'null',
    });
    assert.equal(answer.status, 404, await answer.text());
  } finally { await srv.stop(); }
});

test('the Admin page names the run it showed when it cancels, and reloads the list when that run is gone', () => {
  const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
  assert.match(read('../src/lib/api.ts'), /cancelTournament: \(id: string, startAt: string\) => request<\{ ok: boolean; refunds\?: unknown\[\] \}>\(`\/api\/admin\/tournaments\/\$\{encodeURIComponent\(id\)\}\/cancel`, \{ method: 'POST', body: JSON\.stringify\(\{ startAt \}\) \}\)/);
  const page = read('../src/pages/Admin.tsx');
  assert.match(page, /await api\.admin\.cancelTournament\(t\.id, t\.start_at\);/);
  assert.match(page, /if \(e\.code === 'event_changed'\) await loadAll\(\)/);
  // Stuck flows has its own Cancel & refund for the events it lists, with the start time of the row it showed.
  const stuck = read('../src/components/AdminStuckFlows.tsx');
  assert.equal(stuck.match(/await api\.admin\.cancelTournament\(row\.id, row\.start_at\);/g)?.length, 2);
  assert.match(stuck, /if \(\(e as \{ code\?: string \}\)\.code === 'event_changed'\) await load\(\);/);
});
