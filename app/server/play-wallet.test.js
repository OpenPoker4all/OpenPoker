import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migratePlayWallet, movePlayBalance } from './play-wallet.js';

function db() {
  const d = new DatabaseSync(':memory:');
  d.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,balance INTEGER NOT NULL,play_chips INTEGER NOT NULL);
    CREATE TABLE transactions(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER,kind TEXT,currency TEXT,amount INTEGER,balance_after INTEGER,memo TEXT,reference TEXT UNIQUE,created_at TEXT DEFAULT CURRENT_TIMESTAMP);`);
  return d;
}

test('movePlayBalance uses balance cents, returns whole-chip units, and prevents overdrafts', () => {
  const d = db(); d.prepare('INSERT INTO users VALUES(?,?,?)').run(1, 123, 700);
  assert.equal(movePlayBalance(d, 1, 2), 3.23);
  assert.equal(d.prepare('SELECT balance,play_chips FROM users WHERE id=1').get().play_chips, 700);
  assert.throws(() => movePlayBalance(d, 1, -4), error => error.status === 400 && /Insufficient Play Money/.test(error.message));
  assert.throws(() => movePlayBalance(d, 1, 1.5), /safe integer/);
  assert.throws(() => movePlayBalance(d, 1, Number.MAX_SAFE_INTEGER), /overflows cents/);
  d.close();
});

test('migratePlayWallet consolidates legacy chips once and preserves fractional cents/history', () => {
  const d = db(); d.prepare('INSERT INTO users VALUES(?,?,?)').run(1, 123, 7); d.prepare('INSERT INTO users VALUES(?,?,?)').run(2, 900, 0);
  d.prepare('INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference) VALUES(?,?,?,?,?,?,?)').run(1, 'old', 'PLAY', 4, 123, 'old history', 'old-ref');
  const old = { ...d.prepare('SELECT * FROM transactions WHERE reference=?').get('old-ref') };
  assert.deepEqual(migratePlayWallet(d), { migrated: 1, skipped: false });
  assert.deepEqual({ ...d.prepare('SELECT balance,play_chips FROM users WHERE id=1').get() }, { balance: 823, play_chips: 0 });
  assert.deepEqual({ ...d.prepare('SELECT balance,play_chips FROM users WHERE id=2').get() }, { balance: 900, play_chips: 0 });
  assert.equal(d.prepare("SELECT count(*) n FROM transactions WHERE reference='old-ref'").get().n, 1);
  assert.deepEqual({ ...d.prepare('SELECT * FROM transactions WHERE reference=?').get('old-ref') }, old);
  assert.equal(d.prepare("SELECT count(*) n FROM transactions WHERE kind='play_wallet_consolidation'").get().n, 2);
  assert.deepEqual(migratePlayWallet(d), { migrated: 0, skipped: true });
  assert.equal(d.prepare('SELECT count(*) n FROM transactions').get().n, 3);
  d.close();
});

test('migration rejects invalid legacy values and rolls back every user and marker write', () => {
  const d = db(); d.prepare('INSERT INTO users VALUES(?,?,?)').run(1, 100, 2); d.prepare('INSERT INTO users VALUES(?,?,?)').run(2, 200, -1);
  assert.throws(() => migratePlayWallet(d), /Invalid legacy/);
  assert.deepEqual(d.prepare('SELECT balance,play_chips FROM users ORDER BY id').all().map(row => ({ ...row })), [{ balance: 100, play_chips: 2 }, { balance: 200, play_chips: -1 }]);
  assert.equal(d.prepare('SELECT count(*) n FROM play_wallet_migrations').get().n, 0);
  d.close();
});

test('migration rolls back users, receipts, and marker when the second paired receipt fails', () => {
  const d = db(); d.prepare('INSERT INTO users VALUES(?,?,?)').run(1, 100, 2);
  d.exec("CREATE TRIGGER fail_consolidation_credit BEFORE INSERT ON transactions WHEN NEW.currency='USD' BEGIN SELECT RAISE(ABORT,'forced receipt failure'); END");
  assert.throws(() => migratePlayWallet(d), /forced receipt failure/);
  assert.deepEqual({ ...d.prepare('SELECT balance,play_chips FROM users WHERE id=1').get() }, { balance: 100, play_chips: 2 });
  assert.equal(d.prepare('SELECT count(*) n FROM transactions').get().n, 0);
  assert.equal(d.prepare('SELECT count(*) n FROM play_wallet_migrations').get().n, 0);
  d.close();
});

test('migration rejects safe legacy values whose cent conversion or balance overflows', () => {
  const d = db();
  d.prepare('INSERT INTO users VALUES(?,?,?)').run(1, 0, Number.MAX_SAFE_INTEGER);
  assert.throws(() => migratePlayWallet(d), /overflow/);
  assert.deepEqual({ ...d.prepare('SELECT balance,play_chips FROM users WHERE id=1').get() }, { balance: 0, play_chips: Number.MAX_SAFE_INTEGER });
  d.close();
});

