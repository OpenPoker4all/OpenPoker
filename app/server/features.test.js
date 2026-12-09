import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
function startServer() {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'dangro-features-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root, env: { ...process.env, PORT: '0', GGPOKER_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('timeout')); }, 15000);
    child.stdout.on('data', (d) => { out += String(d); const m = out.match(/LISTENING (\d+)/); if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]), data }); } });
    child.stderr.on('data', (d) => process.stderr.write(d));
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`exit ${code}`)); });
  });
}
async function login(port, login, password) {
  const r = await fetch(`http://127.0.0.1:${port}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login, password }) });
  return r.json();
}
const H = (token) => ({ 'content-type': 'application/json', authorization: `Bearer ${token}` });

test('host tables, private tournaments, bonuses and direct messages', async () => {
  const { child, port } = await startServer();
  try {
    const base = `http://127.0.0.1:${port}`;
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);

    const u = await login(port, 'DansiDanutz', 'ggpoker');
    const admin = await login(port, 'admin', 'admin123');

    let r = await fetch(`${base}/api/tables/host`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ name: 'Feature Table', game: 'holdem', seats: 6, sb: 100, bb: 200, min_buyin: 4000, max_buyin: 20000, bombPot: true }) });
    const host = await r.json();
    assert.match(host.id, /^home-\d+-[A-Za-z0-9_-]{22}$/);
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/tables/host`, { headers: H(u.token) });
    const hosted = await r.json();
    assert.equal(hosted.tables.some((t) => t.id === host.id), true);
    assert.equal(hosted.tables.find((t) => t.id === host.id).bomb_pot, 1);
    const publicLobby = await (await fetch(`${base}/api/lobby`)).json();
    assert.equal(publicLobby.tables.some((t) => t.id === host.id), false);

    r = await fetch(`${base}/api/tables/host/${host.id}/mutes`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ userId: 2, muted: true }) });
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/tables/host/${host.id}/mutes`, { headers: H(u.token) });
    assert.equal((await r.json()).muted[0].user_id, 2);

    r = await fetch(`${base}/api/tournaments/host`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ name: 'Feature Freezeout', format: 'NLH', buyin: 1000, fee: 100, starting_stack: 5000, blind_speed: 5, late_reg: 60, mode: 'STANDARD' }) });
    const tourney = await r.json();
    assert.match(tourney.id, /^home-t-\d+-[A-Za-z0-9_-]{22}$/);
    const catalogue = await (await fetch(`${base}/api/tournaments`)).json();
    assert.ok(!JSON.stringify(catalogue).includes(tourney.id));
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/tournaments/${tourney.id}`);
    assert.equal(r.status, 404);
    const admission = async (action, token, body = {}) => fetch(base + '/api/tournaments/' + tourney.id + '/' + action, { method: 'POST', headers: H(token), body: JSON.stringify(body) });
    assert.equal((await admission('invite', admin.token)).status, 403);
    const issued = await admission('invite', u.token);
    assert.equal(issued.status, 200);
    const { invite } = await issued.json();
    assert.ok(invite);
    const balance = async () => (await (await fetch(base + '/api/me', { headers: H(admin.token) })).json()).user.balance;
    const detail = async () => {
      const response = await fetch(base + '/api/tournaments/' + tourney.id, { headers: H(u.token) });
      assert.equal(response.status, 200);
      const body = await response.text();
      assert.ok(!body.includes(invite));
      return JSON.parse(body).tournament;
    };
    const terms = await admission('invitation', admin.token, { invite });
    // payout_curve and play_money let the offer show its entry in the event's own units; n_stacks and
    // starting_stack let an invited player choose their N-Stack start.
    assert.deepEqual(Object.keys(await terms.json()).sort(), ['buyin', 'chip_economy', 'fee', 'id', 'n_stacks', 'name', 'payout_curve', 'play_money', 'starting_stack']);
    const privateDetail = () => fetch(base + '/api/tournaments/' + tourney.id, { headers: H(admin.token) });
    assert.equal((await privateDetail()).status, 404);
    const beforeBalance = await balance();
    const beforeEvent = await detail();
    const listing = await fetch(base + '/api/tournaments', { headers: H(u.token) });
    assert.equal(listing.status, 200);
    const listed = await listing.json();
    assert.ok(listed.tournaments.some(t => t.id === tourney.id));
    assert.ok(!JSON.stringify(listed).includes(invite));
    assert.equal((await admission('register', admin.token)).status, 403);
    assert.equal((await admission('register', admin.token, { invite: 'invalid' })).status, 403);
    assert.equal(await balance(), beforeBalance);
    assert.equal((await detail()).entrants, beforeEvent.entrants);
    assert.equal((await admission('register', admin.token, { invite })).status, 200);
    for (const viewer of [u, admin]) {
      const response = await fetch(base + '/api/tournaments/' + tourney.id, { headers: H(viewer.token) });
      assert.equal(response.status, 200);
      const { players } = await response.json();
      assert.deepEqual(players.map(({ id, nick }) => [id, nick]), [[admin.user.id, admin.user.nick]]);
    }
    assert.equal(await balance(), beforeBalance - beforeEvent.buyin - beforeEvent.fee);
    assert.equal((await detail()).entrants, beforeEvent.entrants + 1);


    r = await fetch(`${base}/api/games/crash`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ action: 'start', bet: 100 }) });
    const crash = await r.json();
    assert.equal(r.status, 200);
    assert.ok(crash.roundId);
    r = await fetch(`${base}/api/games/crash`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ action: 'status', roundId: crash.roundId }) });
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/games/crash`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ action: 'cashout', roundId: crash.roundId }) });
    assert.equal(r.status, 200);

    r = await fetch(`${base}/api/notifications`, { headers: H(u.token) });
    const notices = await r.json();
    assert.equal(notices.unread, 1);
    assert.equal(notices.items[0].kind, 'bonus');
    r = await fetch(`${base}/api/notifications/read`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ keys: notices.items.map((i) => i.key) }) });
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/notifications`, { headers: H(u.token) });
    assert.equal((await r.json()).unread, 0);

    r = await fetch(`${base}/api/cashier`, { headers: H(u.token) });
    const before = (await r.json()).bonuses.find((b) => b.id === 'daily');
    r = await fetch(`${base}/api/cashier/bonus`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ id: 'daily' }) });
    assert.equal(r.status, before.claimed ? 409 : 200);

    r = await fetch(`${base}/api/reports`, { method: 'POST', headers: H(u.token), body: JSON.stringify({ targetId: 2, reason: 'Other', detail: 'test', handId: 'hand-test-1' }) });
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/admin/reports`, { headers: H(admin.token) });
    const reports = await r.json();
    assert.equal(reports.reports[0].hand_id, 'hand-test-1');

    r = await fetch(`${base}/api/elo`, { headers: H(u.token) });
    const elo = await r.json();
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(elo.leaders));
    assert.equal(elo.me.elo, 1000);
    r = await fetch(`${base}/api/elo?game=omaha`, { headers: H(u.token) });
    const ploElo = await r.json();
    assert.equal(ploElo.game, 'omaha');
    assert.equal(ploElo.me.elo, 1000);

    r = await fetch(`${base}/api/messages`, { method: 'POST', headers: H(admin.token), body: JSON.stringify({ peerId: u.user.id, message: 'Feature DM' }) });
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/messages`, { headers: H(u.token) });
    assert.equal((await r.json()).threads.some((t) => t.unread >= 1), true);

    r = await fetch(`${base}/api/tables/host/${host.id}`, { method: 'DELETE', headers: H(u.token) });
    assert.equal(r.status, 200);
    r = await fetch(`${base}/api/tournaments/host/${tourney.id}`, { method: 'DELETE', headers: H(u.token) });
    assert.equal(r.status, 200);
  } finally { child.kill(); }
});

test('SSE notification stream delivers a direct message event', async () => {
  const { child, port } = await startServer();
  const base = `http://127.0.0.1:${port}`;
  const controller = new AbortController();
  try {
    const u = await login(port, 'DansiDanutz', 'ggpoker');
    const admin = await login(port, 'admin', 'admin123');
    const stream = await fetch(`${base}/api/notifications/stream`, { headers: {authorization: `Bearer ${u.token}`}, signal: controller.signal });
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const readEvent = (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return buffer;
        buffer += decoder.decode(value, { stream: true });
        if (buffer.includes('"type":"dm"')) return buffer;
      }
    })();
    await fetch(`${base}/api/messages`, {
      method: 'POST',
      headers: H(admin.token),
      body: JSON.stringify({ peerId: u.user.id, message: 'SSE integration' }),
    });
    const result = await Promise.race([
      readEvent,
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 5000)),
    ]);
    assert.notEqual(result, 'timeout');
    assert.match(String(result), /"type":"dm"/);
  } finally {
    controller.abort();
    child.kill();
  }
});
