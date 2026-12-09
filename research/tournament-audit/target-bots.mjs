// Isolated engine acceptance run. Reuse the real table, evaluator and ticket ledger.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {PokerTable} from '../../app/server/table.js';
import {settleTargetStack} from '../../app/server/target-stack.js';
process.env.GGPOKER_DATA=fs.mkdtempSync(path.join(os.tmpdir(),'target-bots-'));
const {db,awardSatelliteTicket}=await import('../../app/server/db.js');
const event='bot-target',target=1800,initial=6000,ids=[],awards=[],hands=[];
let field=[],unassigned=0;
try {
  for(let i=0;i<6;i++){
    const id=Number(db.prepare('INSERT INTO users(login,nick,password,tickets) VALUES(?,?,?,0)').run('targetbot'+i,'Bot '+i,'fixture').lastInsertRowid);
    ids.push(id);field.push({id,stack:1000});
  }
  let hand=0;
  while(field.length>1){
    assert.ok(++hand<=500,'tournament did not finish');
    let saved;
    const t=new PokerTable({id:event,name:'Target Satellite',game:'holdem',category:'Tournament',sb:50,bb:100,ante:0,min_buyin:100,max_buyin:initial,seats:6,tournament:{mode:'SATELLITE',managed:true}}, {onHandSave:h=>{saved=h}});
    t.holdStart=true;
    for(const [i,p] of field.entries())t.sit({id:p.id,nick:'Bot '+ids.indexOf(p.id)},i,p.stack);
    t.button=(hand-1)%field.length;t.holdStart=false;t.maybeStart();
    for(let calls=0;!saved && calls<100;calls++){
      if(t.actor!=null){const answer=t.act(t.actor,'call');assert.ok(answer.ok,JSON.stringify(answer));}
      else t.tick(Date.now()+100000);
    }
    assert.ok(saved,'missing engine hand');
    const seats=saved.players.sort((a,b)=>(a.seat-t.button+5)%6-(b.seat-t.button+5)%6);
    assert.equal(seats.reduce((s,p)=>s+p.stack,0),field.reduce((s,p)=>s+p.stack,0));
    const settlement=settleTargetStack(seats,target);
    for(const id of settlement.awards){
      assert.ok(!awards.includes(id));awards.push(id);
      awardSatelliteTicket(id,event,'Target-stack qualification');
      awardSatelliteTicket(id,event,'Retry target-stack qualification');
    }
    field=settlement.players.filter(p=>p.stack>0);unassigned+=settlement.unassigned;
    hands.push({hand,board:saved.board,pot:saved.pot,actions:saved.actions,winners:saved.result.winners,qualifiers:settlement.awards,transfers:settlement.transfers,remaining:field.map(({id,stack})=>({id,stack}))});
    assert.equal(field.reduce((s,p)=>s+p.stack,0)+awards.length*target+unassigned,initial);
  }
  const tickets=db.prepare("SELECT user_id,amount FROM transactions WHERE tournament_id=? AND kind='satellite_win'").all(event);
  assert.ok(awards.length>=1);assert.deepEqual(tickets.map(t=>t.user_id).sort(),awards.slice().sort());assert.ok(tickets.every(t=>t.amount===1));
  const trace={event,target,initial,hands,tickets,unassigned,remaining:field.map(({id,stack})=>({id,stack}))};
  if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(trace,null,2));
  console.log(JSON.stringify({hands:hands.length,tickets:tickets.length,remaining:trace.remaining,unassigned}));
}finally{db.close();fs.rmSync(process.env.GGPOKER_DATA,{recursive:true,force:true})}
