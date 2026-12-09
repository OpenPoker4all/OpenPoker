import test from 'node:test';
import assert from 'node:assert/strict';
import {goPayoutStatus} from './flip-go-payout-status.js';
import {observedFlipPrizes} from './flip-go-prizes.js';

test('live 68-player reference shows current prize and next distinct jump',()=>{
  const awards=observedFlipPrizes(10000,68).map(p=>p.amount);
  assert.deepEqual(goPayoutStatus(awards,47),{nextPayout:51,nextPayoutJump:{place:41,amount:60}});
  assert.deepEqual(goPayoutStatus(awards,41),{nextPayout:60,nextPayoutJump:{place:33,amount:70}});
  assert.deepEqual(goPayoutStatus(awards,2),{nextPayout:1083,nextPayoutJump:{place:1,amount:1394}});
});
test('completed, unknown and malformed fields do not advertise another elimination award',()=>{
  for(const left of [0,1,null,undefined,69,1.5])assert.equal(goPayoutStatus([100,60],left),null);
  assert.equal(goPayoutStatus(null,2),null);
  assert.deepEqual(goPayoutStatus([50,50],2),{nextPayout:50,nextPayoutJump:null});
});

import {PokerTable} from './table.js';
test('Go spectator snapshot uses global survivors rather than this table occupancy',()=>{
  const t=new PokerTable({id:'hud',game:'holdem',seats:8,sb:1000,bb:2000,tournament:{managed:true,flipGoFinal:true,playersLeft:47,goAwards:observedFlipPrizes(10000,68).map(p=>p.amount)}});
  assert.equal(t.snapshotFor().tournament.nextPayout,51);
  assert.deepEqual(t.snapshotFor().tournament.nextPayoutJump,{place:41,amount:60});
  t.tournament.playersLeft=1;
  assert.equal(t.snapshotFor().tournament.nextPayout,undefined);
});
test('source Go hand TM6721817820 returns the uncalled blind and awards exactly 4000',()=>{
  const hands=[];
  const t=new PokerTable({id:'source-go',game:'holdem',seats:8,sb:1000,bb:2000,ante:250,min_buyin:1,max_buyin:1000000,
    tournament:{managed:true,baseSb:1000,baseBb:2000,baseAnte:250}},{onHandSave:h=>hands.push(h)});
  t.holdStart=true;
  const players=[['pokorhead',80725],['23BMTF',31146],['Toon68@',44075],['MS17',40475],['Helleristninger',25400],['Rakilya',56200],['a_a_l_v',33300],['Rapher',43950]];
  players.forEach(([id,stack],seat)=>assert.ok(t.sit({id,nick:id},seat,stack).ok));
  t.button=2;t.holdStart=false;t.maybeStart();
  for(const id of ['a_a_l_v','Rapher','pokorhead','23BMTF','Toon68@','MS17','Helleristninger']){
    assert.equal(t.actor,id);assert.ok(t.act(id,'fold').ok);
  }
  assert.equal(t.seatOf('Rakilya').player.stack,58950);
  assert.equal(t.occupiedSeats().reduce((sum,s)=>sum+s.player.stack,0),players.reduce((sum,p)=>sum+p[1],0));
  assert.equal(hands.length,1);
  const result=typeof hands[0].result==='string'?JSON.parse(hands[0].result):hands[0].result;
  assert.equal(result.winners[0].amount,4000);
});
