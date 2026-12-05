import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {replayHoldem} from '../test-support/replay-rotation-hand.js';

test('scheduled Flip final carries three late guest stacks and pays the correct finalists',()=>{
  const f=JSON.parse(readFileSync(new URL('./fixtures/three-stack-guest-final.json',import.meta.url)));
  assert.deepEqual(f.guestDebits,[-100,-100,-100]);
  const stacks=new Map(f.qualifiers);
  assert.equal(stacks.get(3),3000);
  assert.equal(f.hands.length,23);
  const exits=[];
  for(const [i,h] of f.hands.entries()){
    assert.equal(h.hand_no,i+1);
    assert.deepEqual(h.players.map(p=>p.id).sort(),[...stacks].filter(([,n])=>n>0).map(([id])=>id).sort());
    assert.equal(h.pot,h.players.reduce((n,p)=>n+p.totalBet,0));
    const table=replayHoldem(h,stacks);
    for(const p of h.players){
      const actual=table.seats[p.seat].player;
      assert.equal(actual.winAmount,p.win);
      assert.equal(actual.stack,p.stack);
      stacks.set(p.id,actual.stack);
      if(!actual.stack) exits.push(p.id);
    }
    assert.equal([...stacks.values()].reduce((a,b)=>a+b),21000);
  }
  assert.deepEqual(exits,[2,3]);
  assert.equal(stacks.get(1),21000);
  assert.deepEqual(f.credits.toSorted((a,b)=>b[1]-a[1]),[[1,634,'PLAY'],[3,489,'PLAY'],[2,377,'PLAY']]);
  assert.equal(f.credits.reduce((n,c)=>n+c[1],0),f.pool);
});
