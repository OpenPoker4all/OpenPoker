import test from 'node:test';
import assert from 'node:assert/strict';
import {PokerTable} from './table.js';

// PLAYGG Android replay TM6721817974, 13:54 RO, 30 November 2026.
// Capture SHA256 b719e394b7766a7b3f9747516718d8bbc10602f9dd403f8ddf7521ec3015230a.
// Folded hole cards are unobserved; only the two exposed hands are fixed.
test('source Go checkdown pays 26000 to king-high and reproduces every stack',()=>{
  const hands=[];
  const t=new PokerTable({id:'source-checkdown',game:'holdem',seats:6,sb:4000,bb:8000,ante:1000,min_buyin:1,max_buyin:1000000,
    tournament:{managed:true,baseSb:4000,baseBb:8000,baseAnte:1000}},{onHandSave:h=>hands.push(h)});
  t.holdStart=true;
  const players=[['Chisel92',68792,63792],['Rapher',82750,73750],['vandlemn',125432,124432],['Vilis T',254574,253574],['MS17',179360,196360],['Rakilya',99131,98131]];
  players.forEach(([id,stack],seat)=>assert.ok(t.sit({id,nick:id},seat,stack).ok));
  t.button=4;t.holdStart=false;t.maybeStart();
  const cards=text=>text.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
  t.seatOf('Rapher').player.cards=cards('Qh Jc');
  t.seatOf('MS17').player.cards=cards('Kc 8c');
  t.deck=cards('6c 2d Ad 4h 7c');
  const act=(id,action)=>{assert.equal(t.actor,id);assert.ok(t.act(id,action).ok);};
  act('vandlemn','fold');act('Vilis T','fold');act('MS17','call');act('Rakilya','fold');act('Chisel92','fold');act('Rapher','check');
  for(const street of ['flop','turn','river']){assert.equal(t.street,street);act('Rapher','check');act('MS17','check');}
  assert.deepEqual(t.board.map(c=>c.r+c.s),['7c','4h','Ad','2d','6c']);
  for(const [id,,expected] of players)assert.equal(t.seatOf(id).player.stack,expected,id);
  assert.equal(t.occupiedSeats().reduce((n,s)=>n+s.player.stack,0),810039);
  assert.equal(hands.length,1);
  const result=typeof hands[0].result==='string'?JSON.parse(hands[0].result):hands[0].result;
  assert.deepEqual(result.winners.map(w=>[w.nick,w.amount]),[['MS17',26000]]);
});
