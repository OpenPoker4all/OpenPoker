import test from 'node:test';
import assert from 'node:assert/strict';
import {allInEquity,makeDeck} from './poker.js';
import {PokerTable} from './table.js';
const cards=text=>text.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
// Live Go turn 14:03 RO, 30 Nov2026. REA screen78f141c4... shows3 king outs.
const players=[{id:'Rapher',seat:0,cards:cards('Ah Kd')},{id:'Enjoy77',seat:1,cards:cards('Ac Jd')}];
const board=cards('7s Jh 8s 5h');
test('recorded Go turn keeps source6.82/93.18 percent precision',()=>{
 const result=allInEquity(players,board,{decimalPlaces:2});
 assert.equal(result.estimated,false);assert.equal(result.samples,44);
 assert.deepEqual(result.players,[{seat:0,percent:6.82},{seat:1,percent:93.18}]);
 assert.equal(result.decimalPlaces,2);
});
test('Go table snapshot publishes two-decimal equity with exposed cards',()=>{
 const t=new PokerTable({id:'source-go-equity',game:'holdem',seats:2,sb:1,bb:2,tournament:{flipGoFinal:true}});
 t.street='turn';t.handNo=1;t.board=board;t.pot=200;
 const used=new Set([...board,...players.flatMap(p=>p.cards)].map(c=>c.r+c.s));t.deck=makeDeck().filter(c=>!used.has(c.r+c.s));
 players.forEach((p,i)=>{t.seats[i].player={...p,nick:p.id,stack:0,totalBet:100,bet:0,inHand:true,folded:false,allIn:true,acted:true,winAmount:0};});
 t.runout();
 const state=t.snapshotFor(null);
 assert.equal(state.allInEquity.decimalPlaces,2);
 assert.deepEqual(state.allInEquity.players,[{seat:0,percent:6.82},{seat:1,percent:93.18}]);
});
