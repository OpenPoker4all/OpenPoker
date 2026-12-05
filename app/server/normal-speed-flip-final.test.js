import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {replayHoldem} from '../test-support/replay-rotation-hand.js';

const fixture=()=>JSON.parse(readFileSync(new URL('./fixtures/normal-speed-flip-final.json',import.meta.url)));
function verify(d){
 const stacks=new Map(d.qualifiers), busted=[];
 const ladder=[345,285,228,171,114,57];
 assert.equal(d.hands.length,50);
 for(const [i,h] of d.hands.entries()){
  assert.equal(h.hand_no,i+1);
  assert.deepEqual(h.meta.goAwards,ladder);
  const seats=h.players.filter(p=>p.inHand);
  const table=replayHoldem(h,stacks);
  assert.equal(h.pot,seats.reduce((n,p)=>n+p.totalBet,0));
  const lost=seats.filter(p=>!p.stack).sort((a,b)=>stacks.get(a.id)-stacks.get(b.id));
  for(const p of seats){
   const actual=table.seats[p.seat].player;
   assert.equal(actual.winAmount,p.win,'pot recipient or amount');
   assert.equal(actual.stack,p.stack,'closing chips');
   stacks.set(p.id,actual.stack);
  }
  assert.equal([...stacks.values()].reduce((a,b)=>a+b,0),18000);
  busted.push(...lost.map(p=>p.id));
 }
 const survivors=[...stacks].filter(([,n])=>n>0);
 assert.deepEqual(survivors,[[12,18000]]);
 const order=[12,...busted.reverse()];
 assert.deepEqual(d.credits.toSorted((a,b)=>b[1]-a[1]),order.map((id,i)=>[id,ladder[i],'PLAY']),'wallet recipient or amount');
 assert.equal(-d.buyins.reduce((a,b)=>a+b,0),ladder.reduce((a,b)=>a+b,0));
}
test('normal-speed Flip final settles 50 hands and six prizes',()=>verify(fixture()));
test('normal-speed final rejects a balanced wrong pot and wrong wallet',()=>{
 const d=fixture(),ps=d.hands[0].players,w=ps.find(p=>p.win),l=ps.find(p=>p.inHand&&!p.folded&&!p.win);
 l.win=w.win;l.stack+=w.win;w.stack-=w.win;w.win=0;
 assert.throws(()=>verify(d),/pot recipient or amount/);
 const other=fixture();other.credits[0][0]=other.credits[1][0];
 assert.throws(()=>verify(other),/wallet recipient or amount/);
});
