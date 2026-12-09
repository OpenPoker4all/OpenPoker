import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { openFixtureDb, startServer, writeFixture } from './test-helpers.js';

const LOCK_HELD_MS = 300;

// A second process that takes SQLite's write lock, reports it, and commits a little later:
// the position the server's own timers put a test or smoke script in.
async function holdWriteLock(dbPath) {
  const locker = spawn(process.execPath, ['--input-type=module', '-e', `
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
    process.stdout.write('locked\\n');
    setTimeout(() => { db.exec('COMMIT'); db.close(); }, ${LOCK_HELD_MS});
  `, dbPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  let lockerError = '';
  locker.stderr.on('data', chunk => { lockerError += chunk; });
  const closed = once(locker, 'close');
  await Promise.race([
    once(locker.stdout, 'data').then(([chunk]) => assert.match(String(chunk), /locked/)),
    closed.then(([code]) => { throw new Error(`Writer exited before acquiring its lock (${code}): ${lockerError}`); }),
  ]);
  return {
    released: async () => { const [code] = await closed; assert.equal(code, 0, lockerError); },
    kill: () => { if (locker.exitCode === null && locker.signalCode === null) locker.kill('SIGKILL'); },
  };
}

// A database file shaped like the server's (write-ahead log), without booting a server.
function newFixtureDataDir(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dangro-fixture-lock-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(dataDir, 'ggpoker.db'));
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE fixture_rows(n INTEGER NOT NULL)');
  db.close();
  return dataDir;
}

function fixtureRowCount(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'ggpoker.db'), { readOnly: true });
  try { return db.prepare('SELECT COUNT(*) AS rows FROM fixture_rows').get().rows; }
  finally { db.close(); }
}

test('makeDue waits for a short SQLite writer and still updates the tournament', { timeout: 20000 }, async () => {
  const server = await startServer();
  const dbPath = path.join(server.dataDir, 'ggpoker.db');
  let lock;
  try {
    const db = new DatabaseSync(dbPath);
    const tournament = db.prepare('SELECT id,start_at FROM tournaments ORDER BY id LIMIT 1').get();
    db.close();
    assert.ok(tournament?.id);

    lock = await holdWriteLock(dbPath);
    server.makeDue(tournament.id);
    await lock.released();

    const verify = new DatabaseSync(dbPath);
    const updated = verify.prepare('SELECT start_at FROM tournaments WHERE id=?').get(tournament.id);
    verify.close();
    assert.ok(Date.parse(updated.start_at) <= Date.now(), updated.start_at);
  } finally {
    lock?.kill();
    await server.stop();
  }
});

test('writeFixture waits for another writer instead of failing with "database is locked"', { timeout: 20000 }, async (t) => {
  const dataDir = newFixtureDataDir(t);
  const lock = await holdWriteLock(path.join(dataDir, 'ggpoker.db'));
  t.after(() => lock.kill());

  const written = writeFixture(dataDir, (db) => {
    const insert = db.prepare('INSERT INTO fixture_rows(n) VALUES (?)');
    for (let n = 1; n <= 50; n++) insert.run(n);
    return 50;
  });
  await lock.released();

  assert.equal(written, 50);
  assert.equal(fixtureRowCount(dataDir), 50);
});

test('openFixtureDb gives a connection whose own writes wait for another writer', { timeout: 20000 }, async (t) => {
  const dataDir = newFixtureDataDir(t);
  const lock = await holdWriteLock(path.join(dataDir, 'ggpoker.db'));
  t.after(() => lock.kill());

  const db = openFixtureDb(dataDir);
  try {
    // One statement on its own, then a transaction the caller opens: the two ways smoke scripts write.
    db.prepare('INSERT INTO fixture_rows(n) VALUES (1)').run();
    db.exec('BEGIN IMMEDIATE');
    db.prepare('INSERT INTO fixture_rows(n) VALUES (2)').run();
    db.exec('COMMIT');
    assert.equal(db.prepare('SELECT COUNT(*) AS rows FROM fixture_rows').get().rows, 2);
  } finally { db.close(); }
  await lock.released();

  assert.equal(fixtureRowCount(dataDir), 2);
});

test('writeFixture leaves no rows behind when the fixture fails part-way', (t) => {
  const dataDir = newFixtureDataDir(t);

  assert.throws(() => writeFixture(dataDir, (db) => {
    db.prepare('INSERT INTO fixture_rows(n) VALUES (1)').run();
    throw new Error('fixture failed after its first row');
  }), /fixture failed after its first row/);

  assert.equal(fixtureRowCount(dataDir), 0);
});
