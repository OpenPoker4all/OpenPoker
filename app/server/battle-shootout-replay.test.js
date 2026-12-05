import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './fixtures/battle-timeout-20261130.json' with {type:'json'};
import {replayHoldem} from '../test-support/replay-rotation-hand.js';
import {PokerTable} from './table.js';

test('replay saved ten-seat timeout shootout and both final hands through every chip award',()=>{
 const stacks=new Map(fixture.openingStacks);
 for(const hand of fixture.hands){
  const table=replayHoldem(hand,stacks);
  assert.deepEqual(table.result.winners,hand.result.winners,hand.hand_id+' exact recipients and amounts');
  assert.equal(table.result.pot,hand.pot);
  for(const p of hand.players.filter(p=>p.inHand)){
   const actual=table.seats[p.seat].player;
   assert.equal(actual.stack,p.stack,hand.hand_id+' closing stack '+p.id);
   assert.equal(actual.winAmount,p.win);
   stacks.set(p.id,actual.stack);
  }
  assert.equal([...stacks.values()].reduce((a,b)=>a+b,0),18000);
 }
});
test('explicit recorded table capacity takes precedence over legacy stage defaults',()=>{
 const hand=structuredClone(fixture.hands[0]);hand.meta.tableSeats=12;
 assert.equal(replayHoldem(hand,new Map(fixture.openingStacks)).cfg.seats,12);
});
test('new saved hands retain physical seat capacity outside Go tournaments',()=>{
 let saved;const table=new PokerTable({id:'capacity',name:'capacity',game:'holdem',seats:10,sb:1,bb:2,min_buyin:1,max_buyin:18000,rakePercent:0},{onHandSave:h=>{saved=h;}});
 table.saveHand({pot:0});assert.equal(saved.meta.tableSeats,10);
});

test('a sparse legacy shootout fails rather than guessing its physical capacity',()=>{
 const hand=structuredClone(fixture.hands[0]);hand.players=hand.players.filter(p=>p.seat!==2);
 assert.throws(()=>replayHoldem(hand,new Map(fixture.openingStacks)),/ambiguous legacy shootout capacity/);
});
