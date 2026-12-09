import test from 'node:test';
import assert from 'node:assert/strict';
import {PokerTable} from './table.js';

// PLAYGG Android final hand TM6727921894, 30 November 2026.
// Replay capture SHA256 c3b962cae4e276b03cf6e673dcfb0bcfccc6703e32c03fc85918b7eb53032c0b.
// Source displays 2592984 before awarding the 236016 pot: total 2829000.
test('observed Go final hand awards the complete field to Baja_sasa',()=>{
 const saved=[];
 const t=new PokerTable({id:'source-final',game:'holdem',seats:2,sb:14000,bb:28000,ante:3500,min_buyin:1,max_buyin:3000000,
 tournament:{managed:true,baseSb:14000,baseBb:28000,baseAnte:3500}},{onHandSave:h=>saved.push(h)});
 t.holdStart=true;
 t.sit({id:'Baja_sasa',nick:'Baja_sasa'},0,2710992);
 t.sit({id:'Enjoy77',nick:'Enjoy77'},1,118008);
 t.button=1;t.holdStart=false;t.maybeStart();
 const cards=s=>s.split(' ').map(([r,s])=>({r,s,v:'23456789TJQKA'.indexOf(r)+2}));
 t.seatOf('Baja_sasa').player.cards=cards('Kc Tc');
 t.seatOf('Enjoy77').player.cards=cards('Ah 9c');
 t.deck=cards('Ks 7h Qd 4s Qc');
 assert.equal(t.actor,'Baja_sasa');assert.ok(t.act('Baja_sasa','raise',70000).ok);
 assert.equal(t.actor,'Enjoy77');assert.ok(t.act('Enjoy77','allin').ok);
 assert.equal(t.actor,'Baja_sasa');assert.ok(t.act('Baja_sasa','call').ok);
 assert.deepEqual(t.board.map(c=>c.r+c.s),['Qc','4s','Qd','7h','Ks']);
 assert.equal(t.seatOf('Baja_sasa').player.stack,2829000);
 assert.equal(t.seatOf('Enjoy77').player.stack,0);
 assert.equal(saved.length,1);
 const result=typeof saved[0].result==='string'?JSON.parse(saved[0].result):saved[0].result;
 assert.deepEqual(result.winners.map(w=>[w.nick,w.amount]),[['Baja_sasa',236016]]);
});
