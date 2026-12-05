import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {resolveFlipBoards} from './flip.js';
import {flipBonus} from './flip-bonus.js';
import {flipGoPrizes} from './flip-go-prizes.js';
import {replayHoldem} from '../test-support/replay-rotation-hand.js';
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/flip-live-flights-20261130.json',import.meta.url)));
const scheduled=JSON.parse(fs.readFileSync(new URL('./fixtures/scheduled-flip-20261201.json',import.meta.url)));
const laterBonuses=JSON.parse(fs.readFileSync(new URL('./fixtures/scheduled-flip-later-bonuses-20261201.json',import.meta.url)));
// Independent oracle below does not call the production evaluator, bonus
// calculator or pot allocator. A separate test compares the live engine to it.
function five(cards){
 const values=cards.map(c=>c.v).sort((a,b)=>b-a),counts=new Map();
 for(const v of values)counts.set(v,(counts.get(v)||0)+1);
 const groups=[...counts].map(([v,n])=>[n,v]).sort((a,b)=>b[0]-a[0]||b[1]-a[1]);
 const unique=[...counts.keys()].sort((a,b)=>a-b),flush=new Set(cards.map(c=>c.s)).size===1;
 const straight=unique.join(',')==='2,3,4,5,14'?5:unique.length===5&&unique[4]-unique[0]===4?unique[4]:0;
 const pairs=groups.filter(([n])=>n===2).map(([,v])=>v),singles=groups.filter(([n])=>n===1).map(([,v])=>v);
 const result=flush&&straight?[8,straight]:groups[0][0]===4?[7,groups[0][1],groups[1][1]]:groups[0][0]===3&&groups[1]?.[0]===2?[6,groups[0][1],groups[1][1]]:flush?[5,...values]:straight?[4,straight]:groups[0][0]===3?[3,groups[0][1],...singles]:pairs.length===2?[2,...pairs,...singles]:pairs.length?[1,...pairs,...singles]:[0,...values];
 return [...result,...Array(6-result.length).fill(0)].reduce((n,v)=>n*15+v,0);
}
function best(cards){let rank=-1;for(let a=0;a<cards.length;a++)for(let b=a+1;b<cards.length;b++)rank=Math.max(rank,five(cards.filter((_,i)=>i!==a&&i!==b)));return rank;}
const add=(map,key,n)=>map.set(key,(map.get(key)||0)+n);
const sorted=map=>[...map].filter(([,n])=>n).sort(([a],[b])=>String(a).localeCompare(String(b)));
function verify(data){
 let bonuses=0,purchases=0;const flights=new Map();
 for(const h of data.hands){
  const previous=flights.get(h.flight),discard=new Map(h.discarded.map(p=>[p.id,p.card]));
  for(const p of h.seats){
   assert.equal(p.stackBeforeBonus,previous?.get(p.id)??p.purchasedStack,'carry-forward stack');
   if(!previous)purchases+=p.purchasedStack;
   const cards=[...p.hole,discard.get(p.id)],values=cards.map(c=>c.v).sort((a,b)=>a-b);
   const straight=new Set(values).size===3&&(values[2]-values[0]===2||values.join(',')==='2,3,14'),flush=new Set(cards.map(c=>c.s)).size===1;
   const factor=straight&&flush?4:new Set(values).size===1?3:straight||flush?2:0;
   assert.equal(p.bonus,p.purchasedStack*factor,'bonus amount and recipient');
   assert.equal(p.stack,p.stackBeforeBonus+p.bonus);bonuses+=p.bonus;
  }
  const expected=new Map(),returns=new Map();let prior=0;
  for(const cap of [...new Set(h.seats.map(p=>p.stack))].sort((a,b)=>a-b)){
   const eligible=h.seats.filter(p=>p.stack>=cap),pot=(cap-prior)*eligible.length;prior=cap;
   if(eligible.length===1){add(returns,eligible[0].id,pot);continue;}
   h.boards.forEach((board,b)=>{
    const share=Math.floor(pot/h.boards.length)+(b<pot%h.boards.length?1:0),ranks=eligible.map(p=>[p.id,best([...p.hole,...board])]),high=Math.max(...ranks.map(([,rank])=>rank)),ids=ranks.filter(([,rank])=>rank===high).map(([id])=>id);
    assert.equal(share%ids.length,0,'this fixture must not claim unobserved odd-tie ordering');
    for(const id of ids)add(expected,b+':'+id,share/ids.length);
   });
  }
  const actual=new Map(),actualReturns=new Map(),winners=new Map();
  for(const g of h.gains){add(actual,g.board+':'+g.id,g.amount);add(winners,g.id,g.amount);}
  for(const r of h.returns){add(actualReturns,r.key,r.amount);add(winners,r.key,r.amount);}
  assert.deepEqual(sorted(actual),sorted(expected),'each board award and recipient');assert.deepEqual(sorted(actualReturns),sorted(returns),'uncalled return recipient');
  assert.equal([...winners.values()].reduce((a,b)=>a+b,0),h.pot);assert.equal(h.seats.reduce((n,p)=>n+p.stack,0),h.pot);
  assert.deepEqual(sorted(winners),sorted(new Map(h.winners.map(p=>[p.id,p.stack]))),'settled player stacks');flights.set(h.flight,winners);
 }
 assert.equal(purchases,data.purchasedChips);assert.equal(bonuses,data.bonusChips);
 const qualifiers=[...flights].flatMap(([flight,players])=>[...players].map(([id,stack])=>({flight,id,stack})));assert.deepEqual(qualifiers,data.qualifiers);assert.equal(qualifiers.reduce((n,p)=>n+p.stack,0),purchases+bonuses);
}
test('saved live flights independently replay every bonus, board award and qualifying stack',()=>verify(fixture));
test('replay rejects a chip awarded to the wrong player',()=>{const d=structuredClone(fixture);d.hands[0].gains[0].id=d.hands[0].seats.find(p=>p.id!==d.hands[0].gains[0].id).id;assert.throws(()=>verify(d));});
test('replay rejects a changed bonus or chip award',()=>{for(const field of ['bonus','amount']){const d=structuredClone(fixture);if(field==='bonus')d.hands[0].seats[0].bonus++;else d.hands[0].gains[0].amount++;assert.throws(()=>verify(d));}});

test('current engine reproduces all saved live board awards, bonuses and final stacks',()=>{
 verify(fixture);
 for(const h of fixture.hands){
  const discards=new Map(h.discarded.map(p=>[p.id,p.card]));
  for(const p of h.seats)assert.equal(flipBonus([...p.hole,discards.get(p.id)],p.purchasedStack),p.bonus);
  const r=resolveFlipBoards(h.seats,h.boards,h.discarded);
  assert.deepEqual(r.gains,h.gains);assert.deepEqual(r.returns,h.returns);assert.deepEqual(r.winners,h.winners);assert.equal(r.pot,h.pot);
 }
});

function replayScheduledGo(data,{handCount=50,totalChips=14000,winner=568}={}){
 const stacks=new Map(data.qualifiers.map(p=>[p.id,p.stack]));
 assert.equal(data.goHands.length,handCount);
 for(const [i,h] of data.goHands.entries()){
  assert.equal(h.hand_no,i+1,'consecutive saved Go hands');
  const table=replayHoldem(h,stacks);
  const awards=rows=>rows.map(({id,amount,potIndex})=>[id,amount,potIndex]);
  assert.deepEqual(awards(table.result.winners),awards(h.result.winners),h.hand_id+' recipients');
  assert.equal(table.result.pot,h.pot,h.hand_id+' pot');
  assert.equal(h.players.reduce((n,p)=>n+p.stack,0),totalChips,h.hand_id+' total chips');
  for(const p of h.players){
   const actual=table.seats[p.seat].player;
   assert.equal(actual.stack,p.stack,h.hand_id+' carry '+p.id);
   assert.equal(actual.winAmount,p.win,h.hand_id+' award '+p.id);
   stacks.set(p.id,actual.stack);
  }
 }
 const survivors=[...stacks].filter(([,n])=>n>0);
 assert.deepEqual(survivors,[[winner,totalChips]],'final-hand winner and all chips');
 return survivors[0][0];
}
function verifyScheduledPrizes(data,expectedGo){
 const winner=replayScheduledGo(data,expectedGo),runner=data.qualifiers.find(p=>p.id!==winner).id;
 const entries=data.ledger.filter(r=>r.kind==='tourney_buyin');
 assert.equal(entries.length,12);assert.equal(new Set(entries.map(r=>r.user_id)).size,12);
 assert.ok(entries.every(r=>r.currency==='PLAY'&&r.amount===-100));
 const prizes=flipGoPrizes(-entries.reduce((n,r)=>n+r.amount,0),data.qualifiers.length);
 // Two-place native evidence is a pre-start preview, not settled native parity.
 assert.deepEqual(prizes,[{place:1,amount:678},{place:2,amount:522}]);
 const paid=data.ledger.filter(r=>['tourney_win','tourney_payout'].includes(r.kind));
 const expected=prizes.map(({place,amount})=>{
  const id=place===1?winner:runner,entry=entries.find(r=>r.user_id===id);
  return {user_id:id,kind:place===1?'tourney_win':'tourney_payout',currency:'PLAY',amount,reference:entry.reference.replace(/^entry:/,'prize:')};
 });
 assert.deepEqual(paid.sort((a,b)=>b.amount-a.amount),expected,'saved payout recipient, currency, amount and entry');
}
test('scheduled twelve-bot flights independently conserve purchased chips, bonuses and qualifiers',()=>{
 assert.equal(scheduled.purchasedChips,12000);assert.equal(scheduled.bonusChips,2000);verify(scheduled);
 for(const h of scheduled.hands){
  const r=resolveFlipBoards(h.seats,h.boards,h.discarded);
  for(const field of ['gains','returns','winners','pot'])assert.deepEqual(r[field],h[field]);
 }
});
test('scheduled Go replays all fifty hands through final chips and both promised wallet prizes',()=>verifyScheduledPrizes(scheduled));
test('scheduled replay rejects corrupted chips, hand winners and prize receipts',()=>{
 for(const corrupt of [
  d=>d.goHands[0].players[0].stack++,
  d=>d.goHands.find(h=>h.result.reason==='showdown').result.winners[0].id=571,
  d=>d.ledger.find(r=>r.kind==='tourney_win').user_id=571,
  d=>d.ledger.find(r=>r.kind==='tourney_win').amount++,
  d=>d.ledger.find(r=>r.kind==='tourney_win').currency='USD',
  d=>d.ledger.find(r=>r.kind==='tourney_win').reference='prize:wrong-entry',
 ]){const changed=structuredClone(scheduled);corrupt(changed);assert.throws(()=>verifyScheduledPrizes(changed),{code:'ERR_ASSERTION'});}
});

const laterGo={handCount:7,totalChips:20000,winner:570};
function verifyLaterFlightHistory(data){
 verify(data);
 assert.equal(data.savedFlipHands.length,11);
 for(const [i,h] of data.hands.entries()){
  const saved=data.savedFlipHands[i],actual=resolveFlipBoards(h.seats,h.boards,h.discarded);
  assert.equal(saved.hand_no,h.round);
  for(const field of ['gains','returns','winners','pot'])assert.deepEqual(actual[field],h[field]);
  assert.deepEqual(saved.result.winners,h.gains);
  assert.deepEqual(saved.result.returns,h.returns);
  assert.deepEqual(saved.result.boards,h.boards.map(board=>board.map(c=>c.r+c.s)));
  assert.equal(saved.pot,h.gains.reduce((sum,p)=>sum+p.amount,0));
  assert.equal(saved.result.totalCommitted,h.pot);
  assert.deepEqual(saved.players.map(p=>[p.id,p.stack]),h.seats.map(p=>[p.id,h.winners.find(w=>w.id===p.id)?.stack??0]));
 }
}
test('later scheduled flights replay repeated bonuses and all eighteen saved hands through final payouts',()=>{
 assert.equal(laterBonuses.purchasedChips,12000);
 assert.equal(laterBonuses.bonusChips,8000);
 assert.ok(laterBonuses.hands.some(h=>h.round>1 && h.seats.some(p=>p.bonus>0)),'bonus occurs after the opening round');
 verifyLaterFlightHistory(laterBonuses);
 verifyScheduledPrizes(laterBonuses,laterGo);
});
test('later scheduled replay rejects altered carried chips, bonuses, saved awards and prize recipients',()=>{
 for(const corrupt of [
  d=>d.hands.find(h=>h.round>1).seats[0].stackBeforeBonus++,
  d=>d.hands.find(h=>h.round>1 && h.seats.some(p=>p.bonus>0)).seats.find(p=>p.bonus>0).bonus++,
  d=>d.savedFlipHands[0].result.winners[0].id=562,
  d=>d.goHands.at(-1).result.winners[0].amount++,
  d=>d.ledger.find(r=>r.kind==='tourney_win').user_id=565,
 ]){
  const changed=structuredClone(laterBonuses);corrupt(changed);
  assert.throws(()=>{verifyLaterFlightHistory(changed);verifyScheduledPrizes(changed,laterGo);},{code:'ERR_ASSERTION'});
 }
});

test('overlapping schedule replay rejects a balanced but misdirected pot and qualification',()=>{
 const data=JSON.parse(fs.readFileSync(new URL('./fixtures/flip-overlap-opening.json',import.meta.url)));
 verify(data);
 const hand=data.hands[0],loser=hand.seats.find(p=>p.id!==hand.gains[0].id);
 // All accounting rows agree on the wrong recipient; only the cards expose it.
 hand.gains[0].id=hand.winners[0].id=data.qualifiers[0].id=loser.id;
 assert.throws(()=>verify(data),/each board award and recipient/);
});

test('paid guest busts in A, qualifies in B and wins the recorded Go payout',()=>{
 const d=JSON.parse(fs.readFileSync(new URL('./fixtures/disposable-reentry-winner.json',import.meta.url)));
 const entries=d.purchased.filter(x=>x.user_id===d.guest);
 assert.deepEqual(entries.map(x=>[x.flight,x.stack_no,x.amount]),[[1,1,100],...[1,2,3,4,5].map(i=>[2,i,100])]);
 const lastFlight=f=>d.hands.filter(h=>h.meta.flight===f).at(-1).players;
 assert.equal(lastFlight(1).find(p=>p.id===d.guest).stack,0);
 const stacks=new Map();
 for(const q of d.qualifiers){
  assert.equal(lastFlight(q.flight).find(p=>p.id===q.id).stack,q.stack);
  stacks.set(q.id,(stacks.get(q.id)||0)+q.stack);
 }
 assert.equal(stacks.get(d.guest),7000);
 const go=d.hands.filter(h=>h.table_id==='tourney-'+d.event),busted=[];
 for(const [i,h] of go.entries()){
  assert.equal(h.hand_no,i+1);
  const table=replayHoldem(h,stacks);
  const seats=h.players.filter(p=>p.inHand);
  const eliminated=seats.filter(p=>!p.stack).sort((a,b)=>stacks.get(a.id)-stacks.get(b.id));
  for(const p of seats){
   const resolved=table.seats[p.seat].player;
   assert.equal(resolved.winAmount,p.win,h.hand_id);
   assert.equal(resolved.stack,p.stack,h.hand_id);
   stacks.set(p.id,resolved.stack);
  }
  busted.push(...eliminated.map(p=>p.id));
 }
 const places=[d.guest,...busted.reverse()];
 assert.deepEqual([...stacks].filter(([,n])=>n>0),[[d.guest,17000]]);
 assert.deepEqual(d.settlement.credits.map(x=>[x.user_id,x.amount,x.currency]),places.map((id,i)=>[id,[490,404,323,242,161,80][i],'PLAY']));
 assert.equal(d.purchased.reduce((n,x)=>n+x.amount,0),d.settlement.credits.reduce((n,x)=>n+x.amount,0));
});
