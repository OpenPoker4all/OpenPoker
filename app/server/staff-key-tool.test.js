import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readStaffKeys } from './operator-listener.js';

const TOOL = fileURLToPath(new URL('../../deploy/staff-key.sh', import.meta.url));
const LONG_AFTER_EXPIRY_MS = 400 * 86_400_000;

test('the key tool creates, adds, lists and cancels one helper key without sending the private key', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'staff-key-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const remote = join(dir, 'remote');
  const stub = (name, body) => { writeFileSync(join(dir, name), body); chmodSync(join(dir, name), 0o755); };
  // "ssh" runs the remote command here, with the server's directory moved into the test folder.
  stub('ssh', `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const command = process.argv[3].replaceAll('/etc/dangg/operator-tls/staff', ${JSON.stringify(remote)});
process.exit(spawnSync('bash', ['-c', command], { stdio: 'inherit' }).status ?? 1);
`);
  stub('sudo', '#!/bin/bash\nexec "$@"\n');
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync('bash', [TOOL, ...args],
      { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, STAFF_KEY_PASSOUT: 'pass:fixture' } });
    return { status, out: stdout + stderr };
  };

  const created = run('create', '7', dir);
  assert.equal(created.status, 0, created.out);
  const base = join(dir, 'openplayers-support-7');
  for (const end of ['key', 'pem', 'p12']) assert.equal(statSync(`${base}.${end}`).mode & 0o077, 0, `${end} is private`);
  const certificate = new X509Certificate(readFileSync(`${base}.pem`));
  assert.equal(certificate.ca, false);
  assert.equal(run('create', '7', dir).status, 1, 'an existing key is never overwritten');

  assert.match(run('list', 'host').out, /No support keys/);
  const added = run('add', 'host', '7', `${base}.pem`);
  assert.equal(added.status, 0, added.out);
  assert.deepEqual(readdirSync(remote), ['7.pem']);
  assert.doesNotMatch(readFileSync(join(remote, '7.pem'), 'utf8'), /PRIVATE/);
  const { keys, problems } = readStaffKeys(remote);
  assert.deepEqual([problems, keys.get(certificate.fingerprint256)?.userId], [[], 7]);
  assert.equal(readStaffKeys(remote, Date.now() + LONG_AFTER_EXPIRY_MS).keys.size, 0, 'an expired key is refused');
  assert.match(run('list', 'host').out, /user 7/);

  const refused = [
    ['add', 'host', '8', `${base}.pem`], ['add', 'host', '8', `${base}.key`], ['add', 'host', '8', TOOL], ['add', 'host', '8; id', `${base}.pem`],
    ['add', '-oProxyCommand=id', '8', `${base}.pem`], ['cancel', 'host', '8'], ['cancel', 'host', '../7'], ['create', '0', dir],
  ];
  for (const args of refused) assert.equal(run(...args).status, 1, args.join(' '));
  assert.deepEqual(readdirSync(remote), ['7.pem']);

  assert.equal(run('cancel', 'host', '7').status, 0);
  assert.equal(existsSync(join(remote, '7.pem')), false);
  assert.equal(run('nonsense').status, 2);
});
