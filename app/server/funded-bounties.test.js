// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bountyLedger, bountyPart, mysteryField } from './funded-bounties.js';

function event(mode) {
  const db = new DatabaseSync(':memory:');
  const ledger = bountyLedger(db);
  const t = { id: 'cup', mode, buyin: 202 };
  for (let id = 1; id <= 6; id++) ledger.enter(t, id);
  return { db, ledger, t };
}
test('PKO splits actual pot shares, carries heads and pays the remaining reserve exactly once', () => {
  const { db, ledger, t } = event('BOUNTY');
  const paid = [];
  const credit = (id, n) => paid.push([id,n]);
  const winners = [{id:2,amount:2},{id:3,amount:1}];
  assert.equal(bountyPart(t),101);
  ledger.knockout(t,1,winners,{},credit);
  assert.deepEqual(paid,[[2,34],[3,17]]);
  assert.equal(ledger.head(t,2),134);
  assert.equal(ledger.head(t,3),118);
  ledger.knockout(t,1,winners,{},credit);
  ledger.finish(t,2,credit);
  ledger.finish(t,2,credit);
  assert.deepEqual(paid,[[2,34],[3,17],[2,555]]);
  db.close();
});
test('Mystery waits for closed registration and ITM, rolls failed draws back, drains to champion', () => {
  const { db, ledger, t } = event('MYSTERY');
  let total = 0;
  const credit = (_,n) => { total += n; };
  const ko = (id, left, closed, cb=credit) => ledger.knockout(t,id,[{id:6,amount:10}],{closed,left,places:3},cb);
  ko(1,6,false); ko(2,5,true); ko(3,4,true);
  assert.equal(total,0);
  assert.throws(()=>ko(4,3,true,()=>{throw new Error('wallet offline')}),/wallet offline/);
  ko(4,3,true); const after = total;
  assert.ok(after>0); ko(4,3,true); assert.equal(total,after);
  assert.equal(ledger.remaining(t).length,2);
  ko(5,2,true); ledger.finish(t,6,credit);
  assert.equal(total,606); assert.deepEqual(ledger.remaining(t),[]);
  db.close();
});

test('a bot cannot fund or collect a knockout or champion credit', () => {
  const { db, ledger, t } = event('BOUNTY');
  const paid = [];
  const credit = (id,n) => paid.push([id,n]);
  ledger.knockout(t,'bot-1',[{id:2,amount:10}],{},credit);
  ledger.knockout(t,1,[{id:'bot-1',amount:10}],{},credit);
  assert.deepEqual(paid,[]);
  for (const id of [2,3,4,5,6]) ledger.knockout(t,id,[{id:'bot-1',amount:10}],{},credit);
  ledger.finish(t,'bot-1',credit);
  // A bot champion must not strand the reserve: the best-placed human collects it once.
  assert.deepEqual(paid,[[6,606]]);
  ledger.finish(t,'bot-1',credit); ledger.finish(t,6,credit);
  assert.deepEqual(paid,[[6,606]]);
  db.close();
});

test('Mystery field: registrants bound it while open, the seated field decides once closed', () => {
  // Open registration: six registered, four seated so far, nobody is in the money yet.
  assert.deepEqual(mysteryField({closed:false,remaining:4,registrants:6,places:3}),{left:6,places:3,closed:false});
  // Closed: the busted player still counts, so four left means the 4th-place bust is unpaid...
  assert.deepEqual(mysteryField({closed:true,remaining:4,registrants:6,places:3}),{left:4,places:3,closed:true});
  // ...and three left means the 3rd-place bust finished paid, which opens an envelope.
  const { db, ledger, t } = event('MYSTERY');
  let total = 0;
  const credit = (_,n) => { total += n; };
  ledger.knockout(t,1,[{id:6,amount:10}],mysteryField({closed:true,remaining:4,registrants:6,places:3}),credit);
  assert.equal(total,0);
  ledger.knockout(t,2,[{id:6,amount:10}],mysteryField({closed:true,remaining:3,registrants:6,places:3}),credit);
  assert.ok(total>0);
  db.close();
});

test('a seated leaver keeps their bounty stake in the reserve and the champion collects it', () => {
  const { db, ledger, t } = event('BOUNTY');
  const paid = [];
  const credit = (id,n) => paid.push([id,n]);
  // Player 3 walks away after being seated. Only unseated entrants are withdrawn, so the stake stays funded.
  ledger.knockout(t,1,[{id:2,amount:1}],{},credit);
  ledger.finish(t,2,credit);
  assert.equal(paid.reduce((n,[,a])=>n+a,0),606,'every bounty stake, the leaver\'s included, is paid out');
  assert.deepEqual(paid.at(-1),[2,555]);
  db.close();
});
