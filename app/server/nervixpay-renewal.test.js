// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createNervixPayConnections } from './nervixpay-connections.js';

const merchantId = '11111111-1111-4111-8111-111111111111';
const scopes = ['integrations:verify', 'payment_links:read', 'payment_links:write', 'payments:read'];
const DAY = 86400000;
const sha = value => createHash('sha256').update(value).digest('hex');
const refuse = (status, code) => Response.json({ error: { code, message: 'secret provider detail' } }, { status });

/** NervixPay's renewable contract: it knows only hashes, rotates once per request id and revokes whole families. */
function provider(clock) {
  const state = { credentials: new Map(), approved: false, denied: false, enrollment: null, renewals: [], fail: null, mode: 'live' };
  const receipt = item => ({ ok: true, credentialId: item.id, expiresAt: new Date(item.expires).toISOString(), mode: state.mode, scopes, merchantId });
  const add = (id, access, refresh) => { const item = { id, access, refresh, expires: clock() + 7 * DAY, revoked: false, next: null }; state.credentials.set(id, item); return item; };
  const routes = {
    '/api/agent/device/request'(body) {
      state.enrollment = body;
      return Response.json({ deviceCode: 'device-secret-that-must-never-be-stored-plain', userCode: 'ABCD-EFGH', verificationUri: 'https://nervixpay.live/integrations', expiresAt: new Date(clock() + 600000).toISOString(), interval: 5, mode: body.mode, scopes });
    },
    '/api/agent/device/token'() {
      if (state.denied) return refuse(401, 'invalid_device_code');
      if (!state.approved) return refuse(409, 'authorization_pending');
      const e = state.enrollment;
      return Response.json(receipt(state.credentials.get(e.credentialId) || add(e.credentialId, e.accessHash, e.refreshHash)));
    },
    '/api/agent/renew'(body) {
      state.renewals.push(body);
      const old = state.credentials.get(body.credentialId);
      if (!old || old.refresh !== sha(body.refreshSecret)) return refuse(401, 'invalid_token');
      if (old.revoked) return refuse(401, 'token_revoked');
      if (old.next) return old.next === JSON.stringify(body) ? Response.json(receipt(state.credentials.get(body.newCredentialId))) : refuse(401, 'invalid_token');
      old.next = JSON.stringify(body);
      return Response.json(receipt(add(body.newCredentialId, body.accessSecretHash, body.newRefreshSecretHash)));
    },
  };
  state.bearer = init => {
    const token = init.headers.authorization.slice(7), item = [...state.credentials.values()].find(row => row.access === sha(token));
    return item && !item.revoked && item.expires > clock() ? item : null;
  };
  state.fetch = async (url, init) => {
    const path = new URL(url).pathname, body = init.body ? JSON.parse(init.body) : null;
    const forced = state.fail && await state.fail(path, body, () => routes[path]?.(body));
    if (forced) return forced;
    if (routes[path]) return routes[path](body);
    const item = state.bearer(init);
    if (!item) return refuse(401, 'invalid_token');
    if (init.method === 'DELETE') { for (const row of state.credentials.values()) row.revoked = true; return Response.json({ ok: true }); }
    return Response.json({ ok: true, merchant: { id: merchantId, onboardingCompleted: true, blocked: false }, credential: { id: item.id, mode: state.mode, scopes, expiresAt: new Date(item.expires).toISOString() } });
  };
  return state;
}
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY,banned INTEGER DEFAULT 0,deleted_at TEXT,login TEXT); INSERT INTO users VALUES(1,0,NULL,'owner'),(2,0,NULL,'player')");
  let time = Date.parse('2026-12-24T12:00:00Z');
  const now = () => time, remote = provider(now), encryptionKey = randomBytes(32).toString('base64');
  const create = () => createNervixPayConnections({ db, encryptionKey, fetchImpl: remote.fetch, now });
  const f = { db, remote, create, service: create(), now, advance: ms => { time += ms; } };
  f.start = () => f.service.start({ userId: 1, merchantId, mode: 'live', renewable: true });
  f.connect = async () => { await f.start(); remote.approved = true; f.advance(5000); return f.service.poll(1); };
  f.disk = () => JSON.stringify(['nervixpay_user_connections', 'nervixpay_renewals', 'nervixpay_revocations'].map(name => db.prepare(`SELECT * FROM ${name}`).all()));
  f.usable = () => { const c = f.service.connectionFor(1); return !!c && !!remote.bearer({ headers: { authorization: `Bearer ${c.token}` } }); };
  return f;
}

test('a renewable approval sends only hashes and stores its secrets encrypted', async () => {
  const f = fixture(), status = await f.connect();
  assert.equal(status.status, 'verified');
  assert.equal(status.automaticRenewal, true);
  assert.equal(status.renewalEndsAt, '2027-03-24T12:00:00.000Z');
  const sent = f.remote.enrollment;
  assert.equal(sent.renewable, true);
  const { token } = f.service.connectionFor(1);
  assert.equal(token.startsWith(`nvp.${sent.credentialId}.`), true);
  assert.equal(sha(token), sent.accessHash);
  assert.equal(JSON.stringify(sent).includes(token), false);
  assert.equal(f.disk().includes(token), false);
  assert.equal(JSON.stringify(status).includes(token), false);
});

test('an ordinary approval still asks for no renewal', async () => {
  const f = fixture();
  await f.service.start({ userId: 1, merchantId, mode: 'live' });
  assert.equal('renewable' in f.remote.enrollment, false);
  assert.equal(f.service.status(1).automaticRenewal, false);
});

test('the connection renews before it expires and stays usable for weeks', async () => {
  const f = fixture(); await f.connect();
  const first = f.service.connectionFor(1).token;
  await f.service.renewDue();
  assert.equal(f.remote.renewals.length, 0, 'a fresh key is left alone');
  for (let day = 0; day < 60; day++) { f.advance(DAY); await f.service.renewDue(); assert.equal(f.usable(), true, `day ${day}`); }
  assert.notEqual(f.service.connectionFor(1).token, first);
  assert.equal(new Set(f.remote.renewals.map(r => r.requestId)).size, f.remote.renewals.length);
  for (const sent of f.remote.renewals) assert.equal(f.disk().includes(sent.refreshSecret), false);
});

test('a lost renewal reply is retried with the same prepared key, also after a restart', async () => {
  const f = fixture(); await f.connect(); f.advance(5 * DAY);
  f.remote.fail = async (path, _body, run) => { if (path !== '/api/agent/renew') return null; run(); throw new Error('reply lost'); };
  await f.service.renewDue();
  assert.equal(f.usable(), true, 'the current key keeps working');
  f.remote.fail = null; f.service = f.create();
  await f.service.renewDue();
  assert.equal(f.remote.renewals.length, 1, 'waits before trying again');
  f.advance(11 * 60000); await f.service.renewDue();
  assert.equal(f.remote.renewals.length, 2);
  assert.deepEqual(f.remote.renewals[0], f.remote.renewals[1]);
  assert.equal(f.usable(), true);
  assert.equal(f.service.connectionFor(1).token.includes(f.remote.renewals[0].newCredentialId), true);
});

test('a server that was off past expiry recovers without a new approval', async () => {
  const f = fixture(); await f.connect(); f.advance(20 * DAY);
  assert.equal(f.service.connectionFor(1), null);
  await f.service.renewDue();
  assert.equal(f.usable(), true);
});

test('a reply collected after the prepared key itself expired is renewed once more', async () => {
  const f = fixture(); await f.connect(); f.advance(5 * DAY);
  f.remote.fail = async (path, _body, run) => { if (path !== '/api/agent/renew') return null; run(); throw new Error('reply lost'); };
  await f.service.renewDue(); f.remote.fail = null; f.advance(10 * DAY);
  await f.service.renewDue(); assert.equal(f.service.connectionFor(1), null);
  await f.service.renewDue(); assert.equal(f.usable(), true);
});

test('overlapping renewal runs send one request', async () => {
  const f = fixture(); await f.connect(); f.advance(5 * DAY);
  await Promise.all([f.service.renewDue(), f.service.renewDue()]);
  assert.equal(f.remote.renewals.length, 1);
});

test('revoked access closes the connection and says so without provider text', async () => {
  const f = fixture(); await f.connect(); f.advance(5 * DAY);
  for (const row of f.remote.credentials.values()) row.revoked = true;
  await f.service.renewDue();
  const status = f.service.status(1);
  assert.equal(status.status, 'error'); assert.match(status.lastError, /revoked/i);
  assert.equal(JSON.stringify(status).includes('secret provider detail'), false);
  assert.equal(f.service.connectionFor(1), null);
  f.remote.credentials.clear();
  assert.equal((await f.start()).status, 'pending', 'can be connected again');
});

test('a refused renewal keeps the current key, reports it and tries again later', async () => {
  const f = fixture(); await f.connect(); f.advance(5 * DAY);
  f.remote.fail = async path => path === '/api/agent/renew' ? refuse(401, 'invalid_token') : null;
  await f.service.renewDue();
  assert.equal(f.usable(), true); assert.match(f.service.status(1).renewalError, /did not renew/i);
  f.remote.fail = null; f.advance(7 * 3600000); await f.service.renewDue();
  assert.equal(f.service.status(1).renewalError, null); assert.equal(f.usable(), true);
});

test('a renewal reply for another merchant, mode or key is never adopted', async () => {
  for (const patch of [{ merchantId: '33333333-3333-4333-8333-333333333333' }, { mode: 'test' }, { credentialId: '33333333-3333-4333-8333-333333333333' }, { scopes: ['payments:read'] }]) {
    const f = fixture(); await f.connect(); const before = f.service.connectionFor(1).token; f.advance(5 * DAY);
    f.remote.fail = async (path, _body, run) => path === '/api/agent/renew' ? Response.json({ ...await run().json(), ...patch }) : null;
    await f.service.renewDue();
    assert.equal(f.service.connectionFor(1).token, before); assert.ok(f.service.status(1).renewalError);
  }
});

test('disconnect during a renewal wins and the late key is revoked', async () => {
  const f = fixture(); await f.connect(); f.advance(5 * DAY);
  let release; const wait = new Promise(resolve => { release = resolve; });
  f.remote.fail = async (path, _body, run) => { if (path !== '/api/agent/renew') return null; const reply = run(); await wait; return reply; };
  const renewing = f.service.renewDue(); await new Promise(resolve => setImmediate(resolve));
  await f.service.disconnect(1); release(); await renewing;
  assert.equal(f.service.status(1).status, 'disabled'); assert.equal(f.service.connectionFor(1), null);
  assert.equal([...f.remote.credentials.values()].every(row => row.revoked), true);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM nervixpay_renewals').get().n, 0);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM nervixpay_revocations').get().n, 0);
  f.advance(DAY); await f.service.renewDue(); assert.equal(f.remote.renewals.length, 1);
});

test('disconnect after a lost approval reply revokes the key NervixPay already issued', async () => {
  const f = fixture(); await f.start(); f.remote.approved = true; f.advance(5000);
  f.remote.fail = async (path, _body, run) => { if (path !== '/api/agent/device/token') return null; run(); throw new Error('reply lost'); };
  assert.equal((await f.service.poll(1)).status, 'pending');
  f.remote.fail = null; await f.service.disconnect(1);
  assert.equal([...f.remote.credentials.values()].every(row => row.revoked), true);
});

test('a lost approval reply completes on the next check', async () => {
  const f = fixture(); await f.start(); f.remote.approved = true; f.advance(5000);
  f.remote.fail = async (path, _body, run) => { if (path !== '/api/agent/device/token') return null; run(); throw new Error('reply lost'); };
  await f.service.poll(1); f.remote.fail = null; f.advance(5000);
  assert.equal((await f.service.poll(1)).status, 'verified'); assert.equal(f.usable(), true);
});

test('a declined approval ends the request and a test grant never becomes live', async () => {
  const denied = fixture(); await denied.start(); denied.remote.denied = true; denied.advance(5000);
  assert.equal((await denied.service.poll(1)).status, 'denied');
  const f = fixture(); f.remote.mode = 'test';
  assert.equal((await f.connect()).status, 'error'); assert.equal(f.service.connectionFor(1), null);
  assert.equal([...f.remote.credentials.values()].every(row => row.revoked), true);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM nervixpay_renewals').get().n, 0);
});

test('an approval code that timed out offers a new request instead of waiting for a renewal', async () => {
  const f = fixture(); await f.start();
  f.remote.fail = path => path.endsWith('/token') ? refuse(410, 'device_code_expired') : null;
  f.advance(700000); const expired = await f.service.poll(1);
  assert.equal(expired.status, 'expired');
  assert.equal(expired.automaticRenewal, false, 'nothing was approved, so nothing renews');
  f.remote.fail = null;
  assert.equal((await f.connect()).status, 'verified');
  f.advance(8 * DAY);
  const lapsed = f.service.status(1);
  assert.equal(lapsed.status, 'expired'); assert.equal(lapsed.automaticRenewal, true, 'an approved connection still recovers by itself');
});

test('after 90 days renewal stops and asks for a new approval', async () => {
  const f = fixture(); await f.connect();
  for (let day = 0; day < 89; day++) { f.advance(DAY); await f.service.renewDue(); }
  const sent = f.remote.renewals.length;
  f.advance(6 * DAY); await f.service.renewDue();
  assert.equal(f.remote.renewals.length, sent);
  assert.match(f.service.status(1).renewalError, /90 days/);
});

test('a banned owner is not renewed', async () => {
  const f = fixture(); await f.connect(); f.advance(5 * DAY);
  f.db.prepare('UPDATE users SET banned=1 WHERE id=1').run(); await f.service.renewDue();
  assert.equal(f.remote.renewals.length, 0);
});

test('banned owners do not hold up anyone else', async () => {
  const f = fixture(); await f.connect();
  const columns = table => f.db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  for (let id = 10; id < 25; id++) {
    f.db.prepare("INSERT INTO users VALUES(?,1,NULL,'banned')").run(id);
    for (const table of ['nervixpay_user_connections', 'nervixpay_renewals']) {
      const names = columns(table);
      f.db.prepare(`INSERT INTO ${table}(${names}) SELECT ${names.map(n => (n === 'user_id' ? id : n === 'credential_expires_at' ? "'2026-12-20T00:00:00.000Z'" : n))} FROM ${table} WHERE user_id=1`).run();
    }
  }
  f.advance(5 * DAY); await f.service.renewDue();
  assert.equal(f.remote.renewals.length, 1); assert.equal(f.usable(), true);
});

test('disconnect after a lost renewal reply also revokes the renewed key', async () => {
  const f = fixture(); await f.connect(); f.advance(5 * DAY);
  f.remote.fail = async (path, _body, run) => { if (path !== '/api/agent/renew') return null; run(); throw new Error('reply lost'); };
  await f.service.renewDue(); f.remote.fail = null; f.advance(3 * DAY);
  assert.equal(f.service.status(1).status, 'expired'); assert.match(f.service.status(1).lastError, /being renewed/);
  await f.service.disconnect(1);
  assert.equal([...f.remote.credentials.values()].every(row => row.revoked), true);
});

test('starting again revokes a key whose approval reply was lost, and undelivered revocations are retried', async () => {
  const f = fixture(); await f.start(); f.remote.approved = true; f.advance(5000);
  f.remote.fail = async (path, _body, run) => { if (path === '/api/v1/credential') throw new Error('offline'); if (path !== '/api/agent/device/token') return null; run(); return refuse(429, 'rate_limited'); };
  assert.equal((await f.service.poll(1)).status, 'error');
  const issued = [...f.remote.credentials.values()][0]; await f.start(); assert.equal(issued.revoked, false);
  f.remote.fail = null; await f.service.renewDue(); assert.equal(issued.revoked, true);
});
