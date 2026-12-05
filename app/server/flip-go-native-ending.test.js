import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PokerTable} from './table.js';

const native=JSON.parse(fs.readFileSync(new URL('./fixtures/native-go-ending-20261202.json',import.meta.url)));
const cards=values=>values.map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
function replay(source){
 const saved=[],ids=Object.keys(source.opening),{sb,bb,ante}=source.blinds;
 const table=new PokerTable({id:'native-ending',game:'holdem',seats:ids.length,sb,bb,ante,
  min_buyin:1,max_buyin:2000000,tournament:{managed:true,baseSb:sb,baseBb:bb,baseAnte:ante}},
  {onHandSave:hand=>saved.push(hand)});
 table.holdStart=true;
 ids.forEach((id,seat)=>assert.ok(table.sit({id,nick:id},seat,source.opening[id]).ok));
 table.button=ids.length-1;table.holdStart=false;table.maybeStart();
 assert.equal(table.pot+table.totalBets(),source.forcedPot);
 for(const id of ids){
  // B folded before the flop in the three-player source. These are explicitly
  // synthetic hidden cards, disjoint from every observed card, not a transcription.
  table.seatOf(id).player.cards=cards(source.cards[id]??['2s','4s']);
 }
 table.deck=cards([...source.board].reverse());
 const act=(id,action,amount)=>{
  assert.equal(table.actor,id);const result=table.act(id,action,amount);
  assert.ok(result.ok,JSON.stringify(result));
 };
 return {table,saved,act};
}
function verify({table,saved},source){
 assert.deepEqual(table.board.map(c=>c.r+c.s),source.board);
 for(const [id,stack] of Object.entries(source.closing))assert.equal(table.seatOf(id).player.stack,stack,id);
 assert.equal(table.occupiedSeats().reduce((sum,s)=>sum+s.player.stack,0),native.fieldTotal);
 assert.equal(saved.length,1);
 const result=typeof saved[0].result==='string'?JSON.parse(saved[0].result):saved[0].result;
 assert.equal(saved[0].pot,source.pot);
 assert.deepEqual(result.winners.map(w=>[w.id,w.amount]),[[source.winner,source.pot]]);
}

test('native third-place elimination preserves per-player antes and awards the 713364 pot to three eights with the ace kicker',()=>{
 const source=native.thirdPlace,run=replay(source),{table,act}=run;
 act('A','raise',108500);act('B','fold');act('C','call');
 assert.equal(table.pot,source.preflopPot);
 assert.deepEqual(table.board.map(c=>c.r+c.s),source.board.slice(0,3));
 act('C','allin');act('A','call');
 verify(run,source);
});

test('native final hand handles the short all-in re-raise and leaves the flush winner with all 1805000 field chips',()=>{
 const source=native.final,run=replay(source),{table,act}=run;
 act('A','call');act('B','check');
 assert.equal(table.pot,source.preflopPot);
 act('B','check');act('A','check');
 assert.deepEqual(table.board.map(c=>c.r+c.s),source.board.slice(0,4));
 act('B','bet',source.turnBet);act('A','raise',source.turnRaiseTo);
 act('B','allin');
 assert.equal(table.toCall(table.seatOf('A').player),source.lastCall);
 act('A','call');
 verify(run,source);
});
