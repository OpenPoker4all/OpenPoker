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
const REOPENED = 'reopened-run';
const MOVED = 'moved-run';
const TWICE = 'cancelled-twice';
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

test('a cancel that names the run before the event was reopened is refused, and the reopened run keeps its entrant', { timeout: 60000 }, async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const startAt = new Date(Date.now() + HOUR_MS).toISOString();
    const save = async (status) => {
      const saved = await srv.post('/api/admin/tournaments', { token: admin, body: {
        id: REOPENED, name: 'Reopened', mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 0, status, max_players: 9,
        starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1, start_at: startAt,
      } });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
    };
    const listed = async () => (await srv.get('/api/admin/tournaments', { token: admin })).data.tournaments.find((t) => t.id === REOPENED);
    const cancel = (body) => srv.post(`/api/admin/tournaments/${REOPENED}/cancel`, { token: admin, body });
    await save('registering');
    const reviewed = await listed();
    assert.ok(reviewed.run_id, 'the list names the run it shows');

    // The run the admin read ends, and the event is opened again under the same ID and the same start time.
    await save('completed');
    await save('registering');
    const reopened = await listed();
    assert.equal(reopened.start_at, reviewed.start_at);
    assert.notEqual(reopened.run_id, reviewed.run_id, 'a reopened event is a new run');
    const player = (await srv.post('/api/auth/register', { body: { login: 'reopened_run_1', nick: 'Reopened 1', password: 'secret12' } })).data;
    const chips = async () => (await srv.get('/api/me', { token: player.token })).data.user.play_chips;
    const before = await chips();
    assert.equal((await srv.post(`/api/tournaments/${REOPENED}/register`, { token: player.token })).status, 200);
    const paid = await chips();
    assert.ok(paid < before, 'the entry was paid for');

    const stale = await cancel({ startAt: reviewed.start_at, run: reviewed.run_id });
    assert.equal(stale.status, 409, JSON.stringify(stale.data));
    assert.equal(stale.data.code, 'event_changed');
    assert.equal((await listed()).status, 'registering', 'the reopened run is still open');
    assert.equal(await chips(), paid, 'its entrant was not refunded');

    // Naming the run that is open now cancels it and refunds the entry.
    const current = await cancel({ startAt: reopened.start_at, run: reopened.run_id });
    assert.equal(current.status, 200, JSON.stringify(current.data));
    assert.notEqual((await listed()).status, 'registering', 'the run is closed');
    assert.equal(await chips(), before, 'the entry came back');
  } finally { await srv.stop(); }
});

test('a cancel that names only the run is refused once the event has moved to another start time', { timeout: 60000 }, async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: MOVED, name: 'Moved', mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 0, status: 'registering', max_players: 9,
      starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1, start_at: new Date(Date.now() + HOUR_MS).toISOString(),
    } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const listed = async () => (await srv.get('/api/admin/tournaments', { token: admin })).data.tournaments.find((t) => t.id === MOVED);
    const reviewed = await listed();

    // A house event that does not fill moves to its next daily start with this statement; its status stays as it was.
    const next = new Date(Date.now() + 25 * HOUR_MS).toISOString();
    writeFixture(srv.dataDir, (db) => db.prepare("UPDATE tournaments SET start_at=? WHERE id=? AND status='registering'").run(next, MOVED));
    assert.notEqual((await listed()).run_id, reviewed.run_id, 'an event at another start time is another run');

    const stale = await srv.post(`/api/admin/tournaments/${MOVED}/cancel`, { token: admin, body: { run: reviewed.run_id } });
    assert.equal(stale.status, 409, JSON.stringify(stale.data));
    assert.equal(stale.data.code, 'event_changed');
    assert.equal((await listed()).status, 'registering', 'the event is still open');
  } finally { await srv.stop(); }
});

test('an event cancelled, opened again with the same start time and cancelled again refunds its entrant both times', { timeout: 60000 }, async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const event = {
      id: TWICE, name: 'Cancelled twice', mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 0, status: 'registering', max_players: 9,
      starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 0, start_at: new Date(Date.now() + HOUR_MS).toISOString(),
    };
    // This prize structure refunds a cancellation through references made for the run, not for the entry.
    const open = async () => {
      const saved = await srv.post('/api/admin/tournaments', { token: admin, body: event });
      assert.equal(saved.status, 200, JSON.stringify(saved.data));
      writeFixture(srv.dataDir, (db) => db.prepare("UPDATE tournaments SET payout_curve='gg' WHERE id=?").run(TWICE));
    };
    const listed = async () => (await srv.get('/api/admin/tournaments', { token: admin })).data.tournaments.find((t) => t.id === TWICE);
    const player = (await srv.post('/api/auth/register', { body: { login: 'cancelled_twice_1', nick: 'Twice 1', password: 'secret12' } })).data;
    const chips = () => srv.balance(player.token);
    const before = await chips();
    const enterAndCancel = async (label) => {
      await open();
      assert.equal((await srv.post(`/api/tournaments/${TWICE}/register`, { token: player.token })).status, 200, label);
      assert.ok(await chips() < before, `${label}: the entry was paid for`);
      const run = await listed();
      const cancelled = await srv.post(`/api/admin/tournaments/${TWICE}/cancel`, { token: admin, body: { startAt: run.start_at, run: run.run_id } });
      assert.equal(cancelled.status, 200, `${label}: ${JSON.stringify(cancelled.data)}`);
      assert.equal(await chips(), before, `${label}: the entry came back`);
    };
    await enterAndCancel('first run');
    await enterAndCancel('second run, same start time');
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
  // The check is this build's: the call goes only to a server that has said it is this build (reviewed-action-build.test.js).
  assert.match(read('../src/lib/api.ts'), /cancelTournament: \(id: string, startAt: string, run\?: string\) => toSameBuild\(\(\) => request<\{ ok: boolean; refunds\?: unknown\[\] \}>\(`\/api\/admin\/tournaments\/\$\{encodeURIComponent\(id\)\}\/cancel`, \{ method: 'POST', body: JSON\.stringify\(\{ startAt, run \}\) \}\)\)/);
  const page = read('../src/pages/Admin.tsx');
  assert.match(page, /await api\.admin\.cancelTournament\(t\.id, t\.start_at, t\.run_id\);/);
  assert.match(page, /if \(e\.code === 'event_changed'\) await loadAll\(\)/);
  // Stuck flows has its own Cancel & refund for the events it lists, with the start time of the row it showed.
  const stuck = read('../src/components/AdminStuckFlows.tsx');
  assert.equal(stuck.match(/await api\.admin\.cancelTournament\(row\.id, row\.start_at, row\.run_id\);/g)?.length, 2);
  // The lists behind those two buttons carry the run with the row.
  assert.equal(read('./admin-stuck-flows.js').match(/SELECT id, name, [^`]*start_at, run_id FROM tournaments/g)?.length, 2);
  assert.match(stuck, /if \(\(e as \{ code\?: string \}\)\.code === 'event_changed'\) await load\(\);/);
});
