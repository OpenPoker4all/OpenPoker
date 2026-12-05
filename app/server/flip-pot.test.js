import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveFlipBoards, flipPotSummary, flipHistoryPot} from './flip.js';
const cards=s=>s.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
// PLAYGG RO Android, Stage C table 6, 2026-11-30. Native spectator history
// TM6727434521 and TM6727434527. Expected totals transcribed from the source.
test('native eight-way hand and final heads-up preserve all 26,000 chips',()=>{
 const hands=['Tc 9s','8s 7s','Jc 5c','8c 7h','7c 6c','Kd 8d','Kc 4s','As Qs'];
 const first=resolveFlipBoards([2000,3000,1000,1000,5000,5000,4000,5000].map((stack,id)=>({id,stack,hole:cards(hands[id])})),['8h 4h 3d 6d Ks','Ad 5d Th 9h 9d'].map(cards),[]);
 assert.deepEqual(first.winners,[{id:0,stack:7000},{id:5,stack:19000}]);
 assert.deepEqual(flipPotSummary(first),{pot:26000,totalCommitted:26000});
 const final=resolveFlipBoards([{id:0,stack:7000,hole:cards('Ah 6h')},{id:5,stack:19000,hole:cards('Kc 8d')}],[cards('5c Th 8h 4c 2c')],[]);
 assert.deepEqual(final.gains,[{id:5,board:0,amount:14000}]);
 assert.deepEqual(final.returns,[{key:5,amount:12000}]);
 assert.deepEqual(final.winners,[{id:5,stack:26000}]);
 assert.deepEqual(flipPotSummary(final),{pot:14000,totalCommitted:26000});
});

test('history projects old gross pots without subtracting returns twice from new hands or changing other games',()=>{
 const result={returns:[{key:5,amount:12000}]};
 assert.equal(flipHistoryPot(26000,result,{stage:'flip'}),14000);
 assert.equal(flipHistoryPot(14000,result,{stage:'flip',potSemantics:'contested-v1'}),14000);
 assert.equal(flipHistoryPot(26000,result,{}),26000);
});

// PLAYGG RO 02:25 Stage C table 2, 1 Dec 2026. Public spectator histories
// TM6727926352/6359: bonus-bearing first hand and its four-way continuation.
test('native bonus, two-board ties and uncalled chips reproduce all 32,000 chips across two hands',async()=>{
 const {flipBonus}=await import('./flip-bonus.js');
 const {flipPosting,nextFlipButton}=await import('./flip-posts.js');
 assert.equal(flipBonus(cards('As 9s 6s'),3000),6000);
 const hands=['Qh Qc','Kc 9d','8s 8c','7c 6c','As 9s','8d 4s','9h 6h','Kh Ts'];
 const first=resolveFlipBoards([5000,5000,4000,5000,9000,2000,1000,1000].map((stack,id)=>({id,stack,hole:cards(hands[id])})),['4d Jc Ah Tc Kd','Jh Qs Ad Th 7s'].map(cards),[]);
 assert.deepEqual(first.winners,[{id:0,stack:14000},{id:1,stack:12000},{id:4,stack:4000},{id:7,stack:2000}]);
 assert.deepEqual(first.returns,[{key:4,amount:4000}]);
 assert.deepEqual(flipPotSummary(first),{pot:28000,totalCommitted:32000});
 const button=nextFlipButton(first.winners.map(p=>p.id),1);
 assert.equal(button,4);
 const posting=flipPosting(first.winners.map(p=>({userId:p.id,seat:p.id,stack:p.stack})),{button,level:1});
 assert.equal(posting.smallBlindSeat,7);assert.equal(posting.bigBlindSeat,0);assert.equal(posting.postedPot,400);
 const kept={0:'Kh Js',1:'Qh 4d',4:'8s 8d',7:'Th 4h'};
 const second=resolveFlipBoards(first.winners.map(p=>({...p,hole:cards(kept[p.id])})),['As 5h 5d Qs Ah','4c Qc 4s Tc 8h'].map(cards),[]);
 assert.deepEqual(second.winners,[{id:0,stack:2000},{id:1,stack:23000},{id:4,stack:7000}]);
 assert.deepEqual(second.returns,[{key:0,amount:2000}]);
 assert.deepEqual(flipPotSummary(second),{pot:30000,totalCommitted:32000});
 const next=nextFlipButton(second.winners.map(p=>p.id),button);assert.equal(next,0);
 const three=flipPosting(second.winners.map(p=>({userId:p.id,seat:p.id,stack:p.stack})),{button:next,level:1});
 assert.equal(three.smallBlindSeat,1);assert.equal(three.bigBlindSeat,4);assert.equal(three.postedPot,375);
});

// PLAYGG RO 03:50 Stage G table 3, 1 Dec 2026: TM6731001586,
// TM6731001593, TM6731001596, TM6731001600. Seats retain native clockwise order.
// Opening small stacks are derived from commitment/side-pot eligibility; all
// subsequent award recipients, amounts and the final 28,000 stack were observed.
test('native seven-way table carries every chip through four hands to its sole qualifier',async()=>{
 const {flipPosting,nextFlipButton}=await import('./flip-posts.js');
 const steps=[
  {kept:['Th Tc','5d 4s','Qd Jc','8s 8h','Qh 9s','As 5s','3s 3c'],boards:['6s 9c 8d Kh Qs','4d 3h 6h Td 8c'],winners:[{id:0,stack:14000},{id:2,stack:7500},{id:3,stack:6500}],pot:28000,returns:[],button:2,posted:475,awards:[{2:7500,3:6500},{0:14000}]},
  {kept:{0:'Jh 8c',2:'Qh Jc',3:'9h 9c'},boards:['6h 7d Qd Qs 2s','Td 6s 3c 5c 5d'],winners:[{id:0,stack:6500},{id:2,stack:11750},{id:3,stack:9750}],pot:21500,returns:[{key:0,amount:6500}],button:3,posted:375,awards:[{2:10750},{2:1000,3:9750}]},
  {kept:{0:'6s 3s',2:'7d 2d',3:'Jd 6c'},boards:['Th 2c 3h 6h Js','Qs Ts Ad 6d 3d'],winners:[{id:2,stack:15000},{id:3,stack:13000}],pot:26000,returns:[{key:2,amount:2000}],button:0,posted:375,awards:[{3:13000},{2:13000}]},
  {kept:{2:'Qs Jc',3:'4d 3d'},boards:['Kd Qc 4h 8h 2h'],winners:[{id:2,stack:28000}],pot:26000,returns:[{key:2,amount:2000}],button:2,posted:350,awards:[{2:26000}]},
 ];
 let field=[5000,5000,5000,2000,1000,5000,5000].map((stack,id)=>({id,stack}));
 let button=2;
 for(const step of steps){
  assert.equal(button,step.button);
  const posting=flipPosting(field.map(p=>({userId:p.id,seat:p.id,stack:p.stack})),{button,level:1});
  assert.equal(posting.postedPot,step.posted);
  const result=resolveFlipBoards(field.map(p=>({...p,hole:cards(step.kept[p.id])})),step.boards.map(cards),[]);
  assert.deepEqual(result.winners,step.winners);
  assert.deepEqual(result.returns,step.returns);
  assert.deepEqual(flipPotSummary(result),{pot:step.pot,totalCommitted:28000});
  assert.equal(result.gains.reduce((n,g)=>n+g.amount,0),step.pot);
  assert.deepEqual(result.boards.map((_,board)=>result.gains.filter(g=>g.board===board).reduce((a,g)=>{a[g.id]=(a[g.id]||0)+g.amount;return a;},{})),step.awards);
  assert.equal(result.winners.reduce((n,p)=>n+p.stack,0),28000);
  field=result.winners;
  if(field.length>1)button=nextFlipButton(field.map(p=>p.id),button);
 }
 assert.deepEqual(field,[{id:2,stack:28000}]);
});
