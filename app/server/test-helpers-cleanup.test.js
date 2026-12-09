import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// A test process removes the throwaway data directories it created when it exits,
// so parallel suites do not fill the disk with old test databases.
test('startServer data directories are removed when the test process exits', () => {
  const helpers = path.join(import.meta.dirname, 'test-helpers.js');
  const script = `
    const { startServer } = await import(${JSON.stringify(helpers)});
    const srv = await startServer();
    console.log('DIR=' + srv.dataDir);
    await srv.stop();
    const again = await startServer({ dataDir: srv.dataDir });
    console.log('RESTARTED=' + (again.dataDir === srv.dataDir));
    await again.stop();
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const dir = run.stdout.match(/DIR=(.+)/)?.[1];
  assert.ok(dir, run.stdout);
  assert.match(run.stdout, /RESTARTED=true/, 'a server can restart on the same data before exit');
  assert.equal(fs.existsSync(dir), false, 'the data directory is gone after the process exits');
});

// A test killed by a timeout or Ctrl-C never reaches 'exit', which is how thousands of
// old data directories piled up in the temp folder. A signal removes them too.
for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`startServer data directories are removed when the test process gets ${signal}`, async () => {
    const helpers = path.join(import.meta.dirname, 'test-helpers.js');
    const script = `
      const { startServer } = await import(${JSON.stringify(helpers)});
      const srv = await startServer();
      console.log('DIR=' + srv.dataDir);
      setInterval(() => {}, 1000);
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    const dir = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no DIR line: ' + out)), 30_000);
      child.stdout.on('data', (d) => {
        out += String(d);
        const m = out.match(/DIR=(.+)\n/);
        if (m) { clearTimeout(timer); resolve(m[1]); }
      });
    });
    assert.equal(fs.existsSync(dir), true);
    const exited = new Promise((resolve) => child.once('exit', (code, sig) => resolve(sig)));
    child.kill(signal);
    assert.equal(await exited, signal, 'the process still dies by the signal');
    assert.equal(fs.existsSync(dir), false, 'the data directory is gone after the signal');
  });
}
