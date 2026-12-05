import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {replayHoldem} from '../test-support/replay-rotation-hand.js';

test('six funded Flip flights carry 12,000 chips into Go and pay each elimination rank',()=>{
  const f=JSON.parse(readFileSync(new URL('./fixtures/six-flight-final.json',import.meta.url)));
  assert.equal(new Set(f.debits.map(([id])=>id)).size,12);
  assert.equal(f.debits.length,12);
  for(const [,amount,currency] of f.debits) assert.deepEqual([amount,currency],[-100,'PLAY']);
  const stacks=new Map(f.qualifiers);
  assert.equal(stacks.size,6);
  for(const n of stacks.values()) assert.equal(n,2000);
  assert.equal(f.hands.length,16);
  const exits=[];
  for(const [i,h] of f.hands.entries()){
    assert.equal(h.hand_no,i+1);
    assert.deepEqual(h.players.map(p=>p.id).sort(),[...stacks].filter(([,n])=>n>0).map(([id])=>id).sort());
    assert.equal(h.pot,h.players.reduce((n,p)=>n+p.totalBet,0));
    const replay=replayHoldem(h,stacks);
    for(const p of h.players){
      const actual=replay.seats[p.seat].player;
      assert.deepEqual([actual.winAmount,actual.stack],[p.win,p.stack]);
      stacks.set(p.id,actual.stack);
      if(!actual.stack) exits.push(p.id);
    }
    assert.equal([...stacks.values()].reduce((a,b)=>a+b),12000);
  }
  const finalists=[...stacks].filter(([,n])=>n>0);
  assert.equal(finalists.length,1);
  const ranking=[finalists[0][0],...exits.reverse()];
  const expected=[345,285,228,171,114,57].map((n,i)=>[ranking[i],n,'PLAY']);
  assert.deepEqual(f.credits.toSorted((a,b)=>b[1]-a[1]),expected);
});
