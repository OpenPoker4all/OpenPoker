// Natural nine-survivor path. The finite envelope amounts below are a DanGG
// Play Money fixture, not a claim about the operator's real-money distribution.
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {randomInt} from 'node:crypto';
import {PokerTable} from '../../app/server/table.js';
import {mysteryBattleAwards} from '../../app/server/mystery-battle-settlement.js';
process.env.GGPOKER_DATA=fs.mkdtempSync(path.join(os.tmpdir(),'battle-bots-'));
const {db,addTransactionEx}=await import('../../app/server/db.js');
const event='battle-bot-audit',hands=[],ids=[],envelopes=[50,50,75,75,100,100,150,156],finish=[],expected=new Map();
const credit=(id,amount,kind,ref)=>{addTransactionEx(id,kind,amount,event,'PLAY',{tournamentId:event,reference:ref,onDuplicate:'skip'});expected.set(id,(expected.get(id)??100)+amount)};
function shuffled(a){a=[...a];for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}return a}
let field=[],finalists=null,protectedEight=null;
const timeoutFixture=process.argv.includes('--timeout');
try{
 for(let i=0;i<18;i++){const id=Number(db.prepare('INSERT INTO users(login,nick,password,balance) VALUES(?,?,?,10000)').run('battle'+i,'Bot '+i,'fixture').lastInsertRowid);ids.push(id);field.push({id,stack:1000});credit(id,-100,'tourney_buyin','in:'+id)}
 while(field.length>1){
  const n=hands.length+1;assert.ok(n<500);if(timeoutFixture && !protectedEight && field.length>9 && field.length<18){
    protectedEight=field.slice().sort((a,b)=>b.stack-a.stack||a.id-b.id).slice(0,8).map(p=>p.id);
  }
  const stage=field.length<=9?'final':protectedEight?'shootout':'rush';
  if(stage==='final'&&!finalists){assert.equal(field.length,9);finalists=field.map(p=>p.id)}
  const selected=stage==='final'?field:stage==='shootout'?field.filter(p=>!protectedEight.includes(p.id)):shuffled(field).slice(0,Math.min(5,field.length-8));let saved;
  const t=new PokerTable({id:event,name:'Mystery Battle audit',game:'holdem',sb:50,bb:100,seats:selected.length,min_buyin:1,max_buyin:18000,tournament:{mode:'BOUNTY',managed:true,bounty:1}},{onHandSave:h=>saved=h});
  t.holdStart=true;selected.forEach((p,i)=>t.sit({id:p.id,nick:'Bot '+p.id},i,p.stack));t.button=(n-1)%selected.length;t.holdStart=false;t.maybeStart();
  for(let steps=0;steps<200&&!saved;steps++){if(t.actor!=null){assert.ok(t.act(t.actor,'allin').ok)}else t.tick(Date.now()+100000)}
  assert.ok(saved);const bust=t.occupiedSeats().map(s=>s.player).filter(p=>p.stack===0);
  const awards=mysteryBattleAwards(stage==='shootout'?'rush':stage,bust,t.bountyPots,()=>envelopes.splice(randomInt(envelopes.length),1)[0]);
  for(const a of awards)for(const p of a.shares)credit(p.id,p.amount,'battle_bounty','ko:'+a.eliminated+':'+p.id);
  // Best starting stack finishes highest for simultaneous eliminations;
  // equal stacks finish by clockwise order after the button.
  const clock=p=>(p.seat-t.button-1+selected.length)%selected.length;
  bust.sort((a,b)=>selected.find(p=>p.id===a.id).stack-selected.find(p=>p.id===b.id).stack||clock(b)-clock(a));
  finish.push(...bust.map(p=>p.id));
  for(const p of selected)p.stack=t.seatOf(p.id).player.stack;
  field=field.filter(p=>p.stack>0);assert.equal(field.reduce((s,p)=>s+p.stack,0),18000);
  hands.push({hand:n,stage,board:saved.board,pot:saved.pot,actions:saved.actions,winners:saved.result.winners,bust:bust.map(p=>p.id),awards,remaining:field.length});
 }
 if(timeoutFixture){assert.equal(protectedEight.length,8);assert.ok(protectedEight.every(id=>finalists.includes(id)));assert.ok(hands.some(h=>h.stage==="shootout"));}
 const places=[field[0].id,...finish.reverse()];assert.equal(new Set(places).size,18);
 [400,300,200].forEach((amount,i)=>credit(places[i],amount,'battle_place','place:'+(i+1)));
 assert.equal(envelopes.length,0);
 const ledger=db.prepare('select user_id,kind,amount,currency from transactions where tournament_id=? order by id').all(event);
 const fees=18*8;assert.equal(ledger.reduce((s,p)=>s+p.amount,0)+fees,0);
 for(const id of ids)assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users where id=?').get(id).play_chips,expected.get(id));
 if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify({event,protectedEight,finalists,places,hands,ledger,fees},null,2));
 console.log(JSON.stringify({champion:places[0],hands:hands.length,rush:hands.filter(h=>h.stage==='rush').length,bounty:756,prizes:900,fees,ledger:ledger.length}));
}finally{db.close();fs.rmSync(process.env.GGPOKER_DATA,{recursive:true,force:true})}
