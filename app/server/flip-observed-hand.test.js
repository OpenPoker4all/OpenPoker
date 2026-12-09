import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveFlipBoards} from './flip.js';
import {flipBonus} from './flip-bonus.js';

// PLAYGG RO $3 Stage G, 2026-11-30 02:50. Anonymous seat numbers clockwise
// from the top then down the left edge, as shown in the spectator view.
// The next deal showed 4,975 / 1,475 / 12,775 / 1,375 behind after posting
// antes of 25 and blinds 200 (seat 3), 100 (seat 5).
test('the observed five-way Flip pays each board and side pot to the reference seats',()=>{
  const cards=text=>text.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
  const seats=[[1,2000,'Qc Tc'],[2,5000,'As Js'],[3,4000,'Ks Kd'],[4,5000,'7s 6s'],[5,5000,'Ad 9d']]
    .map(([id,stack,hand])=>({id,stack,hole:cards(hand)}));
  const boards=['8d 2d 9c 6h Jc','2c 8c Qd 4h 9s'].map(cards);
  const result=resolveFlipBoards(seats,boards,[]);
  assert.equal(result.pot,21000);
  assert.deepEqual(result.winners,[{id:1,stack:5000},{id:2,stack:1500},{id:3,stack:13000},{id:5,stack:1500}]);
});

test('the remaining reference deals carry all chips through to the sole qualifier',()=>{
  const cards=text=>text.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
  const settle=(stacks,holes,boards)=>resolveFlipBoards(stacks.map(({id,stack})=>({id,stack,hole:cards(holes[id])})),boards.map(cards),[]).winners;
  const four=[{id:1,stack:5000},{id:2,stack:1500},{id:3,stack:13000},{id:5,stack:1500}];
  const two=settle(four,{1:'Ac Th',2:'7c 3s',3:'Ks Js',5:'7s 2c'},['As 5h Ts 7d 8d','Kh 2d 9h Qh Ah']);
  assert.deepEqual(two,[{id:1,stack:13000},{id:3,stack:8000}]);
  const last=settle(two,{1:'Ts 8h',3:'Kc 9c'},['3c Jd 6h 9h 3d']);
  assert.deepEqual(last,[{id:1,stack:5000},{id:3,stack:16000}]);
  assert.deepEqual(settle(last,{1:'9d 8s',3:'Ah Js'},['3h 7s 2c 3c 5d']),[{id:3,stack:21000}]);
});

test('the observed 44-qualifier Go final hand awards all 261,760 chips to trip eights',async()=>{
  const {PokerTable}=await import('./table.js');
  const card=([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2});
  const t=new PokerTable({id:'go-final',name:'Go',game:'holdem',seats:9,sb:12000,bb:24000,tournament:{mode:'STANDARD',flipGoFinal:true}});
  t.button=1;t.handNo=1;t.street='river';t.board=['8s','7h','Jh','2s','8h'].map(card);
  t.pot=261760;
  for(const [i,cards,stack] of [[0,['9c','8d'],1696240],[1,['Kd','6d'],0]])
    t.seats[i].player={id:i+1,nick:'Seat '+i,stack,totalBet:130880,bet:0,inHand:true,folded:false,allIn:!stack,cards:cards.map(card),winAmount:0};
  t.doShowdown();
  assert.deepEqual(t.seats.slice(0,2).map(s=>[s.player.winAmount,s.player.stack]),[[261760,1958000],[0,0]]);
});

// Live Android Stage B spectator capture, 06:18 EET. Commitments exclude
// 25 per-player antes; the displayed main/side pots are 23,250 and 4,500.
test('mobile three-way reference preserves 7,250 uncalled chips and both contested pots',()=>{
  const cards=text=>text.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
  const seats=[[1,10000,'8s 3s'],[2,17250,'As Ad'],[3,7750,'2d 2h']]
    .map(([id,stack,hand])=>({id,stack,hole:cards(hand)}));
  const result=resolveFlipBoards(seats,['4h 4d 9s Tc Td','Kc Kd 7c 4c Kh'].map(cards),[]);
  assert.deepEqual(result.returns,[{key:2,amount:7250}]);
  assert.equal(result.gains.reduce((n,g)=>n+g.amount,0),23250+4500);
  assert.deepEqual(result.winners,[{id:2,stack:35000}]);
});

// PLAYGG Android, 2026-12-02: TM6734980407/0409/0411/0412.
// Seat ids replace public screen names. Opening stacks include any bonus;
// the 5,000 purchase baseline is inferred from the visible 10,000 flush credit.
test('native later-hand bonuses and odd chips carry all 61,000 chips to the final qualifier',()=>{
 const cards=s=>s.match(/../g).map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
 const settle=(field,boards,expected,returned)=>{
  const result=resolveFlipBoards(field.map(([id,stack,hole])=>({id,stack,hole:cards(hole)})),boards.map(cards),[]);
  assert.deepEqual(result.winners,expected.map(([id,stack])=>({id,stack})));
  assert.deepEqual(result.returns,[{key:3,amount:returned}]);
  assert.equal(result.gains.reduce((sum,g)=>sum+g.amount,0)+returned,field.reduce((sum,p)=>sum+p[1],0));
  return result;
 };
 assert.equal(flipBonus(cards('3sTs2s'),5000),10000);
 settle([[0,11750,'Js6h'],[1,7000,'5h3h'],[2,750,'AsKc'],[3,31500,'Ts2s']],
  ['Ac2cQd5sQs','4sJh9sTc8s'],[[1,9375],[2,1500],[3,40125]],19750);
 settle([[1,9375,'Jc9h'],[2,1500,'Ad8d'],[3,40125,'QcTc']],
  ['5sTdAhQh2c','Js8s6d8h3d'],[[1,7875],[2,2250],[3,40875]],30750);
 assert.equal(flipBonus(cards('4h3d2d'),5000),10000);
 const odd=settle([[1,7875,'6c4s'],[2,2250,'Ac9c'],[3,50875,'3d2d']],
  ['QhKs6h2h9d','Jc5d5sTc5h'],[[1,8438],[2,6750],[3,45812]],43000);
 assert.equal(odd.gains.filter(g=>g.id===1).reduce((sum,g)=>sum+g.amount,0),8438);
 assert.equal(odd.gains.filter(g=>g.id===3).reduce((sum,g)=>sum+g.amount,0),2812);
 settle([[1,8438,'6c2s'],[2,6750,'9c5c'],[3,45812,'Kh7h']],
  ['5s7dJdAd3h','QsJsKcJh9d'],[[3,61000]],37374);
});

// TM6733623008/3013, same date: four-way two-board hand followed by heads-up.
// Opening stacks follow the visible ante, blind and all-in action amounts.
test('native four-way settlement and single-board final return preserve all 36,000 chips',()=>{
 const cards=s=>s.match(/../g).map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
 const field=[[1,11500,'KdJd'],[2,4000,'8s8h'],[3,11500,'QcJh'],[4,9000,'Qs5s']]
  .map(([id,stack,hole])=>({id,stack,hole:cards(hole)}));
 const second=resolveFlipBoards(field,['3cJc4s4d7d','2cTc8c3s2d'].map(cards),[]);
 assert.deepEqual(second.winners,[{id:1,stack:28000},{id:2,stack:8000}]);
 const final=resolveFlipBoards(second.winners.map(p=>({...p,hole:cards(p.id===1?'AsJc':'Td2d')})),[cards('8sJh3c3h4d')],[]);
 assert.deepEqual(final.returns,[{key:1,amount:20000}]);
 assert.deepEqual(final.gains,[{id:1,board:0,amount:16000}]);
 assert.deepEqual(final.winners,[{id:1,stack:36000}]);
});
