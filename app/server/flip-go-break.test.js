import test from 'node:test';
import assert from 'node:assert/strict';
import {goBreakBlocksDeal} from './flip-go-break.js';

test('Go tables wait for the field, share a full break, and resume after restore',()=>{
  const t={flipGoFinal:true,levelStartedAt:Date.UTC(2026,10,30,2,52,29)};
  const at=(m,s)=>Date.UTC(2026,10,30,2,m,s);
  const gate=(m,s,live)=>goBreakBlocksDeal(t,at(m,s),()=>live);
  assert.equal(gate(54,56,false),false);
  assert.equal(gate(55,7,true),true);
  assert.equal(t.goBreak.until,null);
  assert.equal(gate(55,29,false),true);
  assert.equal(gate(55,34,false),true);
  assert.equal(t.levelStartedAt+300000-at(60,29),120000); // same two minutes left after the break
  const restored=JSON.parse(JSON.stringify(t));
  assert.equal(goBreakBlocksDeal(restored,at(60,28),()=>false),true);
  assert.equal(goBreakBlocksDeal(restored,at(60,29),()=>false),false);
  assert.equal(restored.goBreak.due,at(115,0));
  assert.equal(goBreakBlocksDeal({},at(55,7),()=>true),false);
});

import { PokerTable } from './table.js';
import { TournamentRoom } from './tournament-room.js';
import { holdForGoBreak } from './flip-go-break.js';

test('two live tables settle both pots, save no hands during the break, and deal again',()=>{
  let now=Date.UTC(2026,10,30,2,54,50);
  const tables=new Map(), hands=[];
  const room=new TournamentRoom({id:'break',seats:2,tournament:{flipGoFinal:true},ops:{table:id=>tables.get(id)}});
  for(const id of ['first','last']){
    const t=new PokerTable({id,name:id,sb:50,bb:100,seats:2,game:'holdem',min_buyin:1500,max_buyin:1500,tournament:room.tournament},{
      onEvent:()=>{},onHandSave:h=>hands.push(h),
      canStartHand:table=>!holdForGoBreak(room,table,now,true)
    });
    tables.set(id,t);room.flights.push({id,index:tables.size});
    for(let seat=0;seat<2;seat++)t.sit({id:id+seat,nick:id+seat,isBot:true},seat,1500);
    assert.ok(t.handInProgress());
  }
  const [first,last]=tables.values();
  now+=17000;
  assert.ok(first.act(first.actor,'fold').ok);
  first.tick(first.nextHandAt+1);
  assert.equal(first.handNo,1);assert.equal(room.tournament.goBreak.until,null);
  now+=22000;
  assert.ok(last.act(last.actor,'fold').ok);
  last.tick(last.nextHandAt+1);
  const resume=room.tournament.goBreak.until;
  assert.equal(resume,now+300000);
  const stacks=()=>[...tables.values()].flatMap(t=>t.occupiedSeats().map(s=>s.player.stack));
  const settled=stacks();assert.equal(settled.reduce((a,b)=>a+b),6000);
  now=resume-1;
  first.tick(now);last.tick(now);
  assert.deepEqual(stacks(),settled);assert.equal(hands.length,2);
  now=resume;first.tick(now);last.tick(now);
  for(const t of tables.values()){assert.equal(t.handNo,2);assert.ok(t.handInProgress());}
});

test('first post-break Go hand reproduces all six PLAYGG stack debits',()=>{
  // PLAYGG RO $0.05 Go Stage, Nov 30, 05:00:31 and 05:00:36 EET.
  const t=new PokerTable({id:'resume',seats:6,game:'holdem',sb:3000,bb:6000,ante:750,min_buyin:1,max_buyin:1000000,
    tournament:{managed:true,baseSb:3000,baseBb:6000,baseAnte:750}},{onEvent:()=>{}});
  t.holdStart=true;
  const seats=[
    ['Lucanator',324823,324073],['SamGoku',5475,1725],['Bob Marley 17',398287,391537],
    ['We Are Electric',81600,80850],['ban8888',112435,111685],['piran777',171072,170322]
  ];
  seats.forEach(([id,stack],i)=>assert.ok(t.sit({id,nick:id},i,stack).ok));
  t.button=5;t.holdStart=false;t.maybeStart();
  assert.equal(t.button,0);
  for(const [id,,expected] of seats)assert.equal(t.seatOf(id).player.stack,expected,id);
  assert.equal(t.occupiedSeats().reduce((n,s)=>n+s.player.totalBet,0),13500);
});
