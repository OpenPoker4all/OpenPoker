// SPDX-License-Identifier: AGPL-3.0-only
// The outside check must still alert when its own server's disk is full (8 and 9 December 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../deploy/nano-uptime-check.sh', import.meta.url));

test('the outside uptime check reports each change once, and never misses an outage when it cannot save its state', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'uptime-'));
  let status = 200, warnings = [];
  const site = http.createServer((_req, res) => { res.statusCode = status; res.end(JSON.stringify({ ok: true, warnings }, null, 1)); });
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
  t.after(() => { site.close(); rmSync(dir, { recursive: true, force: true }); });
  const check = (state = join(dir, 'state'), minute = '30') => new Promise((resolve) => {
    execFile('bash', [SCRIPT], { env: { PATH: process.env.PATH, HOME: dir, TMPDIR: join(dir, 'missing'), DANGGRO_DRY_RUN: '1', DANGGRO_STATE: state,
      DANGGRO_LOG: join(dir, 'log'), DANGGRO_MINUTE: minute, DANGGRO_URL: `http://127.0.0.1:${site.address().port}/healthz` } },
    (_error, stdout) => resolve(stdout.match(/ALERT (\w+)/)?.[1] ?? 'quiet'));
  });

  assert.equal(await check(), 'quiet');
  status = 503;
  assert.deepEqual([await check(), await check()], ['DOWN', 'quiet']);
  status = 200;
  assert.deepEqual([await check(), await check()], ['RECOVERED', 'quiet']);

  warnings = ['disk 93% used', 'one stale room'];
  assert.deepEqual([await check(), await check()], ['WARN', 'quiet']);
  warnings = ['disk 94% used'];
  assert.deepEqual([await check(), await check()], ['WARN', 'quiet']);
  warnings = [];
  assert.deepEqual([await check(), await check()], ['OK', 'quiet']);

  writeFileSync(join(dir, 'state'), '');
  status = 503;
  assert.equal(await check(), 'DOWN', 'an empty state file does not silence the alert');
  assert.equal(readFileSync(join(dir, 'state'), 'utf8').trim(), '503');

  const unwritable = join(dir, 'folder');
  mkdirSync(unwritable);
  assert.deepEqual([await check(unwritable, '03'), await check(unwritable, '08')], ['DOWN', 'DOWN'], 'an outage is never silent');
  status = 200;
  assert.deepEqual([await check(unwritable, '03'), await check(unwritable, '08')], ['WARN', 'quiet']);
});
