// A funded Mystery envelope leaves the pool when it is drawn. The payout and the saved room
// (with the envelope gone) are one step: saved separately, a stop in between restored the
// envelope as undrawn and it was paid a second time, to the champion.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { commitMysteryDraw } from './tournament-state.js';
import { PokerTable } from './table.js';
import { returnMysteryEnvelope, takeMysteryEnvelope } from './gg-tournament-rules.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE ledger(user_id INTEGER, amount INTEGER); CREATE TABLE room(envelopes TEXT); INSERT INTO room VALUES (\'[6000,1000]\');');
  const credit = () => db.prepare('INSERT INTO ledger VALUES (?, ?)').run(7, 6000);
  const saveRoom = () => { db.prepare('UPDATE room SET envelopes=?').run('[1000]'); return true; };
  const state = () => ({ paid: db.prepare('SELECT COALESCE(SUM(amount),0) n FROM ledger').get().n, envelopes: db.prepare('SELECT envelopes FROM room').get().envelopes });
  return { db, credit, saveRoom, state };
}

test('a Mystery payout and the room without that envelope are saved together', () => {
  const { db, credit, saveRoom, state } = fixture();
  commitMysteryDraw(db, { credit, save: saveRoom });
  assert.deepEqual(state(), { paid: 6000, envelopes: '[1000]' });
  db.close();
});

test('when the room cannot be saved the payout is not kept, so the draw can be retried', () => {
  const { db, credit, state } = fixture();
  assert.throws(() => commitMysteryDraw(db, { credit, save: () => false }), /could not be saved/);
  assert.deepEqual(state(), { paid: 0, envelopes: '[6000,1000]' }, 'paid and undrawn can never both be true');
  db.close();
});

test('a failed payout leaves the room as it was', () => {
  const { db, saveRoom, state } = fixture();
  assert.throws(() => commitMysteryDraw(db, { credit: () => { throw new Error('wallet unavailable'); }, save: saveRoom }), /wallet unavailable/);
  assert.deepEqual(state(), { paid: 0, envelopes: '[6000,1000]' });
  db.close();
});

test('inside a step that is already open it joins that step', () => {
  const { db, credit, saveRoom, state } = fixture();
  db.exec('BEGIN IMMEDIATE');
  commitMysteryDraw(db, { credit, save: saveRoom });
  db.exec('ROLLBACK'); // the outer step decides
  assert.deepEqual(state(), { paid: 0, envelopes: '[6000,1000]' });
  db.close();
});

test('an envelope can be put back into the pool and the same one taken out again', () => {
  const afterDraw = { envelopes: [1000, 500], drawn: [250, 6000] };
  const returned = returnMysteryEnvelope(afterDraw, 6000);
  assert.deepEqual(returned, { envelopes: [1000, 500, 6000], drawn: [250] });
  assert.deepEqual(afterDraw, { envelopes: [1000, 500], drawn: [250, 6000] }, 'the input is not changed');
  assert.deepEqual(takeMysteryEnvelope(returned, 6000), { envelopes: [1000, 500], drawn: [250, 6000] });
  assert.equal(takeMysteryEnvelope(returned, 7777), null, 'no such envelope is left');
  assert.deepEqual(returnMysteryEnvelope(afterDraw, 7777), afterDraw, 'an amount that was never drawn changes nothing');
});

function mysteryTable(onBounty) {
  const table = new PokerTable({ id: 'myst', name: 'Mystery', game: 'holdem', sb: 50, bb: 100, seats: 2, min_buyin: 100, max_buyin: 100000,
    tournament: { mode: 'MYSTERY', payoutCurve: 'gg', mysteryFunded: true, mysteryItmUnlocked: true, mysteryPool: { envelopes: [6000], drawn: [] } } },
  { onBounty });
  table.sit({ id: 1, nick: 'Winner' }, 0, 20000);
  table.sit({ id: 2, nick: 'Out' }, 1, 0);
  const out = table.seatOf(2).player;
  out.totalBet = 1000;
  table.bountyPots = [{ eligible: [1, 2], winners: [{ id: 1, nick: 'Winner', invested: 1000 }] }];
  table.bountyAwards = new Map(); // as at the start of a hand
  return { table, out };
}

test('a Mystery draw that could not be paid stays in the pool for any save, and the retry pays that envelope', () => {
  let fail = true;
  const paid = [];
  const { table, out } = mysteryTable((_table, award) => {
    if (fail) throw new Error('The Mystery draw could not be saved; it will be retried.');
    paid.push(award.amount);
  });
  assert.throws(() => table.payBounty(out, 1), /could not be saved/);
  assert.deepEqual(table.tournament.mysteryPool, { envelopes: [6000], drawn: [] },
    'unpaid: a room saved now must still hold the envelope');
  assert.deepEqual(paid, []);

  fail = false;
  table.payBounty(out, 1);
  assert.deepEqual(paid, [6000], 'the retry pays the same envelope');
  assert.deepEqual(table.tournament.mysteryPool, { envelopes: [], drawn: [6000] }, 'and now it has left the pool');
  table.payBounty(out, 1);
  assert.deepEqual(paid, [6000], 'paid once');
});
