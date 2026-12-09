import './audit-clock.cjs';
import {fileURLToPath} from 'node:url';
// Real HTTP registration, server-shuffled cards and WebSocket Go decisions.
// Move the disposable event's start time to each flight cutoff instead of waiting an hour.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {startServer,sleep} from '../../app/server/test-helpers.js';
const srv=await startServer({env:{GGPOKER_TOURNEY_SCHEDULER_MS:'100',NODE_OPTIONS:[process.env.NODE_OPTIONS,'--require '+JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs',import.meta.url)))].filter(Boolean).join(' ')}});
const db=new DatabaseSync(srv.dataDir+'/ggpoker.db'), id='multi-flip-proof', path='/api/tournaments/'+id;
db.exec('PRAGMA busy_timeout = 5000');
const batch=process.argv.includes('--batch');
const bots=[], purchases=[], sockets=[], base=10000, price=110, chips=1000;
const rows=(q,...args)=>db.prepare(q).all(...args);
const status=()=>db.prepare('select status from tournaments where id=?').get(id).status;
const wallet=b=>db.prepare('SELECT balance / 100 AS play_chips FROM users where id=?').get(b.user.id).play_chips;
const post=(b,url,body)=>srv.post(path+url,{token:b.token,body});
async function buy(b,flight,stacks) {
  const before=wallet(b);
  const r=await post(b,'/register',{flight,stacks});
  assert.equal(r.status,200,JSON.stringify(r.data)); assert.equal(before-wallet(b),price*stacks);
  purchases.push({userId:b.user.id,flight,stacks});
}
async function buyMany(b,flights,stacks) {
 const before=wallet(b),r=await post(b,'/register',{flights,stacks});
 assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(before-wallet(b),price*stacks*flights.length);
 for(const flight of flights)purchases.push({userId:b.user.id,flight,stacks});
}
async function rejected(b,flight,stacks) {
  const before=wallet(b),r=await post(b,'/register',{flight,stacks});
  assert.ok(r.status>=400,JSON.stringify(r.data));assert.equal(before,wallet(b));
}
const winners=()=>rows("select f.flight,p.user_id uid,p.stack from flip_event_tables f join flip_players p on p.session_id=f.session where f.event=? and p.state='qualified' order by f.flight",id);
async function until(test,step,description) {
  // Real presentation now holds each two-board hand for about 38 s.
  // A six-player flight may need several complete hands before qualification.
  const end=Date.now()+(process.argv.includes('--real-timing')?300000:90000);
  while(!test() && Date.now()<end){await step();await sleep(70);}
  assert.ok(test(),description);
}
async function flips(){
  for(const b of bots){
    const r=await srv.get(path+'/flip-stage',{token:b.token}),v=r.data;
    assert.equal(r.status,200,JSON.stringify(v));
    // Accounting batches compress only the isolated presentation hold. Keep
    // --real-timing available to audit the unchanged production clock.
    if(v.stage==='showdown'&&!process.argv.includes('--real-timing'))
      db.prepare('UPDATE flip_sessions SET discard_opens_at=?,deadline=? WHERE id=?')
        .run(new Date().toISOString(),new Date(Date.now()+30000).toISOString(),v.sessionId);
    if(v.stage!=='discard'||v.submitted)continue;
    assert.equal(v.hand.length,3);const reply=await post(b,'/flip-stage',{sessionId:v.sessionId,round:v.round,index:2});
    assert.ok([200,409].includes(reply.status),JSON.stringify(reply.data));
  }
}
function advance(minutes) {
  db.prepare('update tournaments set start_at=? where id=?').run(new Date(Date.now()-minutes*60000-1000).toISOString(),id);
}
try {
 db.prepare("insert into tournaments(id,name,game,format,mode,ruleset,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,enabled,play_money) values(?,?,'holdem','NLH','STANDARD','play_flip_go',100,10,0,?,'registering',72,0,1000,1,0,1,1)").run(id,'Multi-flight audit',new Date(Date.now()+3600000).toISOString());
 for(let i=0;i<12;i++){
   const {data:b}=await srv.post('/api/auth/register',{body:{login:'flipproof'+i,nick:'Flip Bot '+i,password:'private-fixture-password'}});
   db.prepare('UPDATE users SET balance=?*100 where id=?').run(base,b.user.id);bots.push(b);
   await buy(b,i<6?1:2,1+i%5);
 }
 await rejected(bots[0],1,1);await rejected(bots[0],3,6);await rejected(bots[0],3,0);
 // Stage the first two flights. A qualifier and a busted player can both enter again.
 advance(10);
 await until(()=>winners().length===2,flips,'first two flights must both qualify a winner');
 assert.notEqual(db.prepare('select stage from flip_event_state where event=?').get(id).stage,'go');
 const preview=(await srv.get(path)).data;
 assert.equal(preview.tournament.flipEntries.qualifiedPlayers,2);assert.equal(preview.tournament.flipEntries.goQualifiers,null);
 assert.deepEqual(preview.payouts,[{place:1,amount:1863},{place:2,amount:1437}],'preview follows current qualifiers and all paid stack contributions');
 const first=winners(), won=new Set(first.map(w=>w.uid)), byId=new Map(bots.map(b=>[b.user.id,b]));
 if(batch)for(const w of first)await buyMany(byId.get(w.uid),[3,4],3);
 else {
 for(const w of first)await buy(byId.get(w.uid),3,3);
 for(const b of bots.filter(b=>!won.has(b.user.id)).slice(0,2))await buy(b,4,2);
 }
 await rejected(bots[0],1,2);
 advance(65);await until(()=>winners().length===4 && db.prepare('select stage from flip_event_state where event=?').get(id)?.stage==='go',flips,'four qualifiers must feed Go');
 const bonusByFlight=new Map();
 for(const row of rows("select f.flight,r.results from flip_event_tables f join flip_rounds r on r.session_id=f.session where f.event=?",id)){
   const bonuses=JSON.parse(row.results).seats.reduce((n,p)=>n+p.bonus,0);
   bonusByFlight.set(row.flight,(bonusByFlight.get(row.flight)||0)+bonuses);
 }
 const grouped=new Map();
 for(const w of winners()){
   assert.equal(w.stack,chips*purchases.filter(p=>p.flight===w.flight).reduce((a,p)=>a+p.stacks,0)+(bonusByFlight.get(w.flight)||0),'flight stacks');
   grouped.set(w.uid,(grouped.get(w.uid)||0)+w.stack);
 }
 assert.equal(grouped.size,batch?2:3,'repeat qualifiers should have one combined Go seat each');
 // A paid flight entry alone does not grant a Go seat.
 const nonqualifiers=bots.filter(b=>!grouped.has(b.user.id));
 assert.ok(nonqualifiers.length);
 for(const b of nonqualifiers){
   const view=await srv.get(path+'/flip-stage',{token:b.token});
   assert.equal(view.data.stage,'eliminated');
   const claim=await post(b,'/play',{});
   assert.equal(claim.status,200);
   assert.deepEqual(claim.data,{flipStage:true},'Paid nonqualifier stays in flight results without a Go table');
 }
 for(const [uid] of grouped){
   const b=byId.get(uid),r=await post(b,'/play',{});assert.ok(r.data.tableId,JSON.stringify(r.data));
   const socket=srv.socket(b.token);sockets.push(socket);await socket.opened;const acted=new Set();
   socket.ws.on('message',raw=>{const m=JSON.parse(raw),s=m.state;if(m.type!=='state'||s.actor!==uid)return;
     const key=s.handNo+':'+s.turnNo;if(acted.has(key))return;acted.add(key);
     socket.send({type:'action',tableId:s.id,action:'allin',handNo:s.handNo,turnNo:s.turnNo});
   });socket.send({type:'join_table',tableId:r.data.tableId});
 }
 await until(()=>status()==='completed',async()=>{},'Go should finish');
 const hands=rows("select hand_no,meta,players,board,pot,actions,result from hands where tournament_id=? and table_id like 'tourney-%' order by id",id);
 assert.ok(hands.length); const seats=h=>JSON.parse(h.players);
 const total=purchases.reduce((s,p)=>s+p.stacks,0);
 assert.equal(seats(hands.at(-1)).filter(p=>p.stack===total*chips+[...bonusByFlight.values()].reduce((a,b)=>a+b,0)).length,1,'one surviving final stack');
 for(const p of seats(hands[0]))assert.equal(p.stack+p.totalBet-p.win,grouped.get(p.id),'Go opening stack');
 const ledger=rows('select user_id,kind,currency,amount,balance_after from transactions where tournament_id=? order by id',id);
 const payouts=ledger.filter(x=>x.amount>0),sum=a=>a.reduce((s,x)=>s+x.amount,0);
 assert.equal(sum(payouts),100*total);assert.equal(sum(ledger.filter(x=>x.amount<0)),-price*total);
 assert.equal(total,batch?45:43);
 const champion=seats(hands.at(-1)).find(p=>p.stack>0);
 const ranking=[champion.id];
 for(const hand of hands.toReversed()){
   const {button,tableSeats}=JSON.parse(hand.meta);
   const start=p=>p.stack+p.totalBet-p.win;
   const clockwise=p=>(p.seat-button-1+tableSeats)%tableSeats;
   const lost=seats(hand).filter(p=>p.stack===0 && start(p)>0)
     .sort((a,b)=>start(b)-start(a)||clockwise(a)-clockwise(b));
   ranking.push(...lost.map(p=>p.id));
 }
 assert.equal(ranking.length,batch?2:3);
 const expected=batch?[2541,1959]:[1818,1401,1081];
 const detail=(await srv.get(path)).data;
 assert.deepEqual(detail.tournament.flipEntries,{players:12,stacks:total,flightRegistrations:purchases.length,qualifiedPlayers:grouped.size,goQualifiers:grouped.size});
 assert.deepEqual(detail.finalBlinds,JSON.parse(hands.at(-1).meta).blinds);
 assert.equal(detail.bubble,null,'every Go qualifier is already paid');
 assert.equal(detail.placesPaid,grouped.size,'completed lobby keeps the unique Go field');
 assert.deepEqual(detail.payouts,expected.map((amount,i)=>({place:i+1,amount})),'completed lobby keeps the locked Go ladder');
 const listed=(await srv.get('/api/tournaments')).data.tournaments.find(t=>t.id===id);
 assert.equal(listed.prizePool,100*total,'listing keeps all stack contributions without fees');
 ranking.forEach((id,i)=>assert.equal(payouts.find(x=>x.user_id===id)?.amount,expected[i]));
 assert.equal(payouts.find(p=>p.kind==='tourney_win').user_id,champion.id);
 assert.equal(payouts.length,batch?2:3);assert.deepEqual(new Set(payouts.map(x=>x.user_id)),new Set(grouped.keys()));
 for(const b of bots){let balance=base;for(const x of ledger.filter(x=>x.user_id===b.user.id)){balance+=x.amount;assert.equal(x.currency,'PLAY');assert.equal(x.balance_after,balance);}assert.equal(wallet(b),balance);}
 const flipRounds=rows("select f.flight,r.round_no,r.results from flip_event_tables f join flip_rounds r on r.session_id=f.session where f.event=? order by f.flight,r.round_no",id).map(r=>{
   const h=JSON.parse(r.results);assert.equal(h.boards.length,h.seats.length>2?2:1);assert.equal(h.winners.reduce((s,w)=>s+w.stack,0),h.pot);
   if(r.round_no===1)for(const p of h.seats)assert.equal(p.stackBeforeBonus,chips*purchases.find(q=>q.flight===r.flight && q.userId===(p.userId??p.id)).stacks);
   return {flight:r.flight,round:r.round_no,pot:h.pot,boards:h.boards,winners:h.winners};
 });
 assert.equal(rows("select id from hands where tournament_id=? and table_id like 'flip:%'",id).length,flipRounds.length);
 const flightSummaries=(await srv.get(path+'/flip-flights',{token:bots[0].token})).data.flights;
 for(const flight of flightSummaries){
   const bought=purchases.filter(p=>p.flight===flight.flight),qualified=winners().filter(p=>p.flight===flight.flight);
   assert.equal(flight.summary.stackPurchases,bought.reduce((sum,p)=>sum+p.stacks,0));
   assert.equal(flight.summary.players,new Set(bought.map(p=>p.userId)).size);
   assert.equal(flight.summary.qualifiers,qualified.length);
   assert.equal(flight.summary.qualifyingChips,qualified.reduce((sum,p)=>sum+p.stack,0));
   assert.deepEqual(flight.qualifiedPlayers.map(p=>[p.id,p.chips]),[...qualified].sort((a,b)=>b.stack-a.stack||a.uid-b.uid).map(p=>[p.uid,p.stack]),'Every carried stack belongs to its actual flight winner');
   assert.equal(flight.summary.stacks?.total??0,bought.reduce((sum,p)=>sum+p.stacks*chips,0)+(bonusByFlight.get(flight.flight)||0));
   if(bought.length)assert.equal(flight.phase,'completed');
 }
 const summary={players:bots.length,purchases:purchases.length,stacks:total,buyins:price*total,fees:10*total,flipHands:flipRounds.length,goHands:hands.length,qualifiers:winners(),goStacks:Object.fromEntries(grouped),payouts,flightSummaries};
 if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify({summary,purchases,flipRounds,goHands:hands.map(h=>({hand:h.hand_no,board:h.board,pot:h.pot,actions:JSON.parse(h.actions),stacks:seats(h).map(({id,stack,totalBet,win})=>({id,stack,totalBet,win}))})),ledger},null,2));
 console.log(JSON.stringify(summary));
}finally{await Promise.all(sockets.map(s=>s.close()));db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});}
