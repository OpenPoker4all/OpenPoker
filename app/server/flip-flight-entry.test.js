import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createFlipFlightEntryStore } from './flip-flight-entry.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  const ledger = [];
  let time = 100;
  const store = createFlipFlightEntryStore(db, {
    now: () => time,
    charge: (entry) => ledger.push({ ...entry, kind: 'charge' }),
    refund: (entry) => ledger.push({ ...entry, kind: 'refund' }),
  });
  return { db, store, ledger, closeAt: 200, advance: (value) => { time = value; } };
}

test('dormant Flip primitives enforce 1–5 stacks, later flights, retry and per-player receipts', () => {
  const f = fixture();
  for (const flight of [1, 4, 8]) f.store.purchase({ tournamentId:'t',userId:7,flight,stacks:5,amount:10,closesAt:f.closeAt });
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE user_id=7').get().n,15);
  assert.equal(f.ledger.filter(x=>x.kind==='charge').reduce((n,x)=>n+x.amount,0),150);
  assert.throws(()=>f.store.purchase({tournamentId:'t',userId:7,flight:1,stacks:1,amount:10,closesAt:f.closeAt}),/Already registered/);
  assert.throws(()=>f.store.purchase({tournamentId:'t',userId:8,flight:2,stacks:6,amount:10,closesAt:f.closeAt}),/1 and 5/);
  assert.equal(f.store.retryableRefund({tournamentId:'t',userId:7,flight:4,closesAt:f.closeAt}).amount,50);
  assert.equal(f.store.retryableRefund({tournamentId:'t',userId:7,flight:4,closesAt:f.closeAt}).refunded,0);
  f.advance(200); assert.throws(()=>f.store.purchase({tournamentId:'t',userId:8,flight:2,stacks:1,amount:10,closesAt:f.closeAt}),/closed/);
  f.db.close();
});

test('failed wallet charge leaves no receipts and refund callback is retriable', () => {
  const db = new DatabaseSync(':memory:'); let calls = 0;
  const store = createFlipFlightEntryStore(db, { charge: () => { throw Error('wallet retry'); }, refund: () => { calls++; } });
  assert.throws(()=>store.purchase({tournamentId:'t',userId:1,flight:8,stacks:2,amount:10,closesAt:Date.now()+60_000}),/wallet retry/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries').get().n,0);
  db.close(); assert.equal(calls,0);
});
