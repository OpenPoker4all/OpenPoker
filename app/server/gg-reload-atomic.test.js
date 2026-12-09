// A paid rebuy or add-on is one unit: the chips at the table, the charge, the pool and the saved
// room. If the room cannot be saved or the charge fails, nothing of it stays, so a restart can
// never find a player charged for chips it does not give back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { commitReload } from './tournament-reloads.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE ledger(user_id INTEGER, amount INTEGER); CREATE TABLE pool(extra INTEGER); INSERT INTO pool VALUES (0);');
  const player = { id: 7, stack: 0, pendingChips: 0, rebuysUsed: 1, addonTaken: false };
  const room = { tournament: { prizePool: 10_000 } };
  const apply = () => { player.pendingChips += 10_000; player.rebuysUsed += 1; return { ok: true, stack: 10_000, rebuysUsed: player.rebuysUsed }; };
  const charge = () => {
    db.prepare('INSERT INTO ledger VALUES (?, ?)').run(player.id, -500);
    db.prepare('UPDATE pool SET extra = extra + 500').run();
    room.tournament.prizePool += 500;
  };
  const written = () => ({ charges: db.prepare('SELECT COUNT(*) n FROM ledger').get().n, extra: db.prepare('SELECT extra FROM pool').get().extra });
  return { db, player, room, apply, charge, written };
}

test('a reload that is charged and saved keeps its chips', () => {
  const { db, player, room, apply, charge, written } = fixture();
  const applied = commitReload(db, { player, room, apply, charge, save: () => true });
  assert.equal(applied.ok, true);
  assert.deepEqual(written(), { charges: 1, extra: 500 });
  assert.equal(player.pendingChips, 10_000);
  assert.equal(room.tournament.prizePool, 10_500);
  db.close();
});

test('a reload whose room cannot be saved charges nothing and gives no chips', () => {
  const { db, player, room, apply, charge, written } = fixture();
  assert.throws(() => commitReload(db, { player, room, apply, charge, save: () => false }), (error) => error.status === 503);
  assert.deepEqual(written(), { charges: 0, extra: 0 }, 'the charge and the pool are rolled back');
  assert.deepEqual({ ...player }, { id: 7, stack: 0, pendingChips: 0, rebuysUsed: 1, addonTaken: false }, 'the seat is as it was');
  assert.equal(room.tournament.prizePool, 10_000);
  db.close();
});

test('a reload whose charge fails gives no chips', () => {
  const { db, player, room, apply, written } = fixture();
  const failing = () => { db.prepare('INSERT INTO ledger VALUES (?, ?)').run(player.id, -500); throw new Error('Insufficient balance'); };
  assert.throws(() => commitReload(db, { player, room, apply, charge: failing, save: () => true }), /Insufficient balance/);
  assert.deepEqual(written(), { charges: 0, extra: 0 });
  assert.equal(player.pendingChips, 0);
  assert.equal(player.rebuysUsed, 1);
  db.close();
});

test('a reload the table refuses writes nothing', () => {
  const { db, player, room, charge, written } = fixture();
  const refused = commitReload(db, { player, room, apply: () => ({ ok: false, error: 'Add-on already taken' }), charge, save: () => true });
  assert.deepEqual(refused, { ok: false, error: 'Add-on already taken' });
  assert.deepEqual(written(), { charges: 0, extra: 0 });
  db.close();
});

test('when the write lock cannot be taken the seat is never touched', () => {
  const { db, player, room, apply, charge, written } = fixture();
  db.exec('BEGIN'); // another transaction is open, so BEGIN IMMEDIATE fails
  let applied = false;
  assert.throws(() => commitReload(db, { player, room, apply: () => { applied = true; return apply(); }, charge, save: () => true }));
  db.exec('ROLLBACK');
  assert.equal(applied, false, 'no chips were added before the lock');
  assert.deepEqual({ ...player }, { id: 7, stack: 0, pendingChips: 0, rebuysUsed: 1, addonTaken: false });
  assert.deepEqual(written(), { charges: 0, extra: 0 });
  db.close();
});

test('a charge that SQLite rolls back by itself still puts the seat and pool back', () => {
  // Codex re-audit of #222: a constraint with automatic rollback ended the transaction, the
  // second ROLLBACK threw, and the seat kept chips nobody paid for.
  const { db, player, room, apply, written } = fixture();
  db.exec('CREATE TABLE once(id INTEGER PRIMARY KEY); INSERT INTO once VALUES (1);');
  const charge = () => {
    db.prepare('INSERT INTO ledger VALUES (?, ?)').run(player.id, -500);
    room.tournament.prizePool += 500;
    db.prepare('INSERT OR ROLLBACK INTO once VALUES (1)').run();
  };
  assert.throws(() => commitReload(db, { player, room, apply, charge, save: () => true }), /UNIQUE/, 'the original error is kept');
  assert.equal(db.isTransaction, false);
  assert.deepEqual({ ...player }, { id: 7, stack: 0, pendingChips: 0, rebuysUsed: 1, addonTaken: false }, 'the seat is as it was');
  assert.equal(room.tournament.prizePool, 10_000);
  assert.deepEqual(written(), { charges: 0, extra: 0 });
  db.close();
});

test('the charge is given the applied result, for the decision receipt', () => {
  const { db, player, room, apply } = fixture();
  let seen = null;
  commitReload(db, { player, room, apply, charge: (result) => { seen = result; }, save: () => true });
  assert.equal(seen.ok, true);
  assert.equal(seen.rebuysUsed, 2);
  db.close();
});
