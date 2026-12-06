import test from 'node:test';
import assert from 'node:assert/strict';
import {PokerTable} from './table.js';

// PLAYGG Android hand TM6732959986, captured 2026-12-01 at 14:07 RO.
// Screenshot SHA256: 08a41de02d7386284a1d91f09003ecc4f7d277bce51377295d9758be7710ad08.
// Clockwise roles are normalized; absolute seats and initial dealer selection are unproven.
// Folded hole cards are unknown and need not be invented for this fold settlement.
test('native Go flop fold returns the uncalled 775 and awards exactly 3100',()=>{
  const saved=[];
  const table=new PokerTable({
    id:'native-go-second-hand',game:'holdem',seats:5,sb:300,bb:600,ante:80,
    min_buyin:1,max_buyin:100000,
    tournament:{managed:true,baseSb:300,baseBb:600,baseAnte:80},
  },{onHandSave:hand=>saved.push(hand)});
  const players=[
    ['SpadeS_SkullS98',47920,47840], // dealer
    ['jimla3',21320,20940], // small blind
    ['RoyalSampler',15920,14640], // big blind
    ['Bidleyy',18920,20740], // UTG, winner
    ['BeBe@Luck',32920,32840], // cutoff
  ];
  table.holdStart=true;
  players.forEach(([id,stack],seat)=>assert.ok(table.sit({id,nick:id},seat,stack).ok));
  table.button=4;
  table.holdStart=false;
  table.startHand();
  const act=(id,action,amount)=>{
    assert.equal(table.actor,id);
    assert.ok(table.act(id,action,amount).ok);
  };
  table.deck=['2s','6h','3c'].map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
  act('Bidleyy','raise',1200);
  act('BeBe@Luck','fold');
  act('SpadeS_SkullS98','fold');
  act('jimla3','fold');
  act('RoyalSampler','call');
  assert.deepEqual(table.board.map(c=>c.r+c.s),['3c','6h','2s']);
  assert.equal(table.seatOf('Bidleyy').player.stack,17640);
  act('RoyalSampler','check');
  act('Bidleyy','bet',775);
  assert.equal(table.seatOf('Bidleyy').player.stack,16865);
  act('RoyalSampler','fold');

  assert.equal(saved.length,1);
  const result=typeof saved[0].result==='string'?JSON.parse(saved[0].result):saved[0].result;
  assert.equal(saved[0].pot,3100,'the uncalled flop bet is outside the contested pot');
  assert.deepEqual(result.winners.map(w=>[w.nick,w.amount]),[['Bidleyy',3100]]);
  for(const [id,,expected] of players)assert.equal(table.seatOf(id).player.stack,expected,id);
  assert.equal(table.occupiedSeats().reduce((sum,seat)=>sum+seat.player.stack,0),137000);
});

test('Go history excludes an unmatched 15-chip settlement return',()=>{
  let saved;
  const t=new PokerTable({id:'short-stack',game:'holdem',seats:2,sb:10,bb:20,min_buyin:1,max_buyin:20000},{onHandSave:h=>{saved=h}});
  t.holdStart=true;
  for(const [seat,stack] of [16985,15].entries())t.sit({id:seat+1,nick:'P'+seat},seat,stack);
  for(const [i,p] of t.seats.map(s=>s.player).entries()){
    p.inHand=true;p.folded=false;p.stack-=i?15:30;p.totalBet=i?15:30;
  }
  t.pot=45;
  const [pot]=t.settlementPots();
  assert.equal(t.handReturns.get(1),15);
  const winner=t.seats[0].player;
  winner.stack+=pot.amount;winner.winAmount=pot.amount;
  t.saveHand({pot:pot.amount});
  assert.deepEqual(saved.players.map(p=>p.stack+p.totalBet-p.win),[16985,15]);
  assert.equal(saved.players.reduce((n,p)=>n+p.totalBet,0),saved.pot);
});
