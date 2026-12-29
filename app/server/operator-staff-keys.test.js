import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startServer } from './test-helpers.js';

const RELOAD_LIMIT_MS = 15_000;
const TOOL = fileURLToPath(new URL('../../deploy/staff-key.sh', import.meta.url));
const freePort = async () => {
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
};
const until = async (what, check) => {
  const end = Date.now() + RELOAD_LIMIT_MS;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail(`timed out: ${what}`);
};

test('each support helper has a separate key, tied to their account and cancelled on its own', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'operator-staff-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const certificate = (name, subject) => execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', `/CN=${subject}`, '-keyout', join(dir, `${name}.key`), '-out', join(dir, `${name}.pem`)], { stdio: 'ignore' });
  certificate('server', 'localhost');
  certificate('operator', 'owner');
  certificate('imitator', 'owner'); // Carries the owner's name, not the owner's key.
  const file = (name) => readFileSync(join(dir, name));
  const port = await freePort();
  const password = randomUUID();
  const srv = await startServer({ env: { NODE_ENV: 'production', GGPOKER_ADMIN_PASSWORD: password, GGPOKER_ADMIN_TLS_DIR: dir,
    GGPOKER_ADMIN_TLS_PORT: String(port), GGPOKER_ADMIN_ORIGIN: `https://localhost:${port}` } });
  t.after(() => srv.stop());

  const call = (key, path, { token, body } = {}) => new Promise((resolve, reject) => {
    const req = https.request({ hostname: '127.0.0.1', port, servername: 'localhost', path, method: body ? 'POST' : 'GET', agent: false,
      ca: file('server.pem'), cert: file(`${key}.pem`), key: file(`${key}.key`),
      headers: { host: `localhost:${port}`, ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) } },
    (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
  const status = (...args) => call(...args).catch(() => 'refused');
  const install = (name, id) => { mkdirSync(join(dir, 'staff'), { recursive: true }); copyFileSync(join(dir, `${name}.pem`), join(dir, 'staff', `${id}.pem`)); };
  const register = async (login) => {
    const { data, status: code } = await srv.post('/api/auth/register', { body: { login, password: 'helper-pass-123', nick: login, email: `${login}@example.test` } });
    assert.ok(data.token, `register ${login}: ${code} ${JSON.stringify(data)}`);
    return { id: data.user.id, token: data.token };
  };
  const [ana, ben, player] = [await register('helper_ana'), await register('helper_ben'), await register('plain_player')];
  for (const [name, person] of [['ana', ana], ['ben', ben]]) {
    execFileSync('bash', [TOOL, 'create', String(person.id), dir], { stdio: 'ignore', env: { ...process.env, STAFF_KEY_PASSOUT: 'pass:fixture' } });
    for (const end of ['key', 'pem']) copyFileSync(join(dir, `openplayers-support-${person.id}.${end}`), join(dir, `${name}.${end}`));
  }
  const admin = await srv.login('admin', password);
  const setRole = (id, role) => call('operator', `/api/admin/users/${id}`, { token: admin, body: { action: 'set_staff', role } });
  assert.equal(await setRole(ana.id, 'support'), 200);
  assert.equal(await setRole(ben.id, 'support'), 200);
  const queue = '/api/admin/attention';

  // A key works only after its public half is installed, without a restart.
  assert.equal(await status('ana', queue, { token: ana.token }), 'refused');
  install('ana', ana.id);
  install('ben', ben.id);
  await until('helper keys accepted', async () => await status('ana', queue, { token: ana.token }) === 200
    && await status('ben', queue, { token: ben.token }) === 200);

  // The key opens the support areas for its own account and nothing else.
  assert.equal(await status('ana', queue), 401);
  assert.equal(await status('ana', '/api/admin/settings', { token: ana.token }), 403);
  assert.equal(await status('ana', queue, { token: admin }), 403, 'an admin login does not work with a helper key');
  assert.equal(await status('ana', '/api/admin/settings', { token: admin }), 403);
  assert.equal(await status('ana', queue, { token: ben.token }), 403, 'another helper cannot use this key');
  assert.equal(await status('ana', queue, { token: player.token }), 403);
  assert.equal(await status('operator', '/api/admin/settings', { token: admin }), 200);

  // Taking the role away stops the key too.
  assert.equal(await setRole(ben.id, null), 200);
  assert.equal(await status('ben', queue, { token: ben.token }), 403);
  assert.equal(await setRole(ben.id, 'support'), 200);

  // Files that cannot be used are ignored; the owner and the other helpers keep working.
  writeFileSync(join(dir, 'staff', `${player.id}.pem`), 'not a certificate');
  copyFileSync(join(dir, 'operator.pem'), join(dir, 'staff', '9001.pem'));
  copyFileSync(join(dir, 'imitator.pem'), join(dir, 'staff', '9002.pem'));
  copyFileSync(join(dir, 'ana.pem'), join(dir, 'staff', 'not-an-id.pem'));
  copyFileSync(join(dir, 'ana.pem'), join(dir, 'staff', '9003.pem')); // Issued for another user.
  // Names go out in every handshake; one this long would break it for the owner too.
  certificate('huge', `x/${Array.from({ length: 1200 }, () => `OU=${'y'.repeat(60)}`).join('/')}`);
  copyFileSync(join(dir, 'huge.pem'), join(dir, 'staff', '9004.pem'));

  // Cancelling one key closes its open connections and leaves the others alone.
  const socket = new WebSocket(`wss://localhost:${port}/ws`, { family: 4, origin: `https://localhost:${port}`,
    ca: file('server.pem'), cert: file('ana.pem'), key: file('ana.key') });
  await new Promise((resolve, reject) => { socket.once('message', resolve); socket.once('error', reject); });
  let closed = false;
  socket.on('error', () => {});
  socket.once('close', () => { closed = true; });
  rmSync(join(dir, 'staff', `${ana.id}.pem`));
  await until('cancelled key disconnected', () => closed);
  assert.equal(await status('ana', queue, { token: ana.token }), 'refused');
  assert.equal(await status('imitator', queue, { token: admin }), 'refused');
  assert.equal(await status('ben', queue, { token: ben.token }), 200);
  assert.equal(await status('operator', '/api/admin/settings', { token: admin }), 200, 'the owner is not demoted by a copy of their key');
});
