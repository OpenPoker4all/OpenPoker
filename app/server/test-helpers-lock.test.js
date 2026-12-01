import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';

test('makeDue waits for a short SQLite writer and still updates the tournament', { timeout: 20000 }, async () => {
  const server = await startServer();
  const dbPath = path.join(server.dataDir, 'ggpoker.db');
  let locker;
  try {
    const db = new DatabaseSync(dbPath);
    const tournament = db.prepare('SELECT id,start_at FROM tournaments ORDER BY id LIMIT 1').get();
    db.close();
    assert.ok(tournament?.id);

    locker = spawn(process.execPath, ['--input-type=module', '-e', `
      import { DatabaseSync } from 'node:sqlite';
      const db = new DatabaseSync(process.argv[1]);
      db.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
      process.stdout.write('locked\\n');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 300);
    `, dbPath], { stdio: ['ignore', 'pipe', 'pipe'] });
    let lockerError = '';
    locker.stderr.on('data', chunk => { lockerError += chunk; });
    const closed = once(locker, 'close');
    await Promise.race([
      once(locker.stdout, 'data').then(([chunk]) => assert.match(String(chunk), /locked/)),
      closed.then(([code]) => { throw new Error(`Writer exited before acquiring its lock (${code}): ${lockerError}`); }),
    ]);

    server.makeDue(tournament.id);
    const [code] = await closed;
    assert.equal(code, 0, lockerError);

    const verify = new DatabaseSync(dbPath);
    const updated = verify.prepare('SELECT start_at FROM tournaments WHERE id=?').get(tournament.id);
    verify.close();
    assert.ok(Date.parse(updated.start_at) <= Date.now(), updated.start_at);
  } finally {
    if (locker?.exitCode === null && locker.signalCode === null) locker.kill('SIGKILL');
    await server.stop();
  }
});
