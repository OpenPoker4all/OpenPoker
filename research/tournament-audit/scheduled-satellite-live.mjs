import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {startServer,sleep} from '../../app/server/test-helpers.js';
import {registerSatelliteTarget} from '../../app/server/satellite-target.js';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const root=fileURLToPath(new URL('../../',import.meta.url)),out=process.argv[2];
const boundTarget=process.argv.includes('--bound-target');
if(boundTarget)assert.ok(out&&!out.startsWith('--'),'Provide an evidence output path for the bound-target run');
const clockStart=Date.now(),serverNow=()=>clockStart+(Date.now()-clockStart)*40; // accelerated-clock.cjs runs 40 times faster
const srv=await startServer({env:{ACCELERATED_CLOCK_START:String(clockStart),DANGG_PLAY_ROTATION:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'1000',NODE_OPTIONS:'--require='+JSON.stringify(fileURLToPath(new URL('./accelerated-clock.cjs',import.meta.url)))}});
const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
db.exec('PRAGMA busy_timeout=5000');
const until=async(fn,label,ms=180000)=>{let end=Date.now()+ms;while(Date.now()<end){if(fn())return;await sleep(30);}throw Error(label);};
let socket;
try{
 const slot=()=>db.prepare("select * from play_rotation_slots where format='target' order by start_at limit 1").get();
 const openSatellites="select s.id from play_rotation_slots s join tournaments t on t.id=s.id where s.format='target' and t.status='registering' order by s.start_at";
 const runningSatellite="select 1 from play_rotation_slots s join tournaments t on t.id=s.id where s.format='target' and t.status='running'";
 // The server starts slots by its own clock, which accelerated-clock.cjs runs 40 times faster than this
 // process's: a slot still ahead here may already be running there, and a running satellite cannot be bound.
 // So judge by status, not by this clock. Take the earliest satellite the server has not started and, in the
 // same transaction, move every unstarted satellite a day ahead, out of that clock's reach: the bind then
 // arrives in time, and no other satellite starts by itself and hands the same six bots tickets.
 const claimSatellite=()=>{
  const later=new Date(serverNow()+86400000).toISOString();
  db.exec('begin immediate');
  try{
   const open=db.prepare(openSatellites).all();
   assert.ok(open.length,'No satellite is still registering');
   for(const row of open)for(const table of ['tournaments','play_rotation_slots'])db.prepare('update '+table+' set start_at=? where id=?').run(later,row.id);
   db.exec('commit');return open[0];
  }catch(error){db.exec('rollback');throw error;}
 };
 await until(slot,'no published satellite');const {id}=boundTarget?claimSatellite():slot(),api='/api/tournaments/'+id;
 const targetId=boundTarget?'scheduled-satellite-target':null;
 if(boundTarget){
 // A satellite the server started before the claim plays on with those bots: let its tickets land first.
 await until(()=>!db.prepare(runningSatellite).get(),'earlier satellite did not finish');
 const admin=await srv.login('admin','admin123');
 const target=await srv.post('/api/admin/tournaments',{token:admin,body:{id:targetId,name:'Scheduled Satellite Target',game:'holdem',buyin:18000,fee:0,gtd:0,start_at:new Date(Date.parse(db.prepare('select start_at from play_rotation_slots where id=?').get(id).start_at)+3600000).toISOString(),status:'registering',max_players:9,starting_stack:10000,blind_speed:8,late_reg:0,mode:'STANDARD',play_money:1}});
 assert.equal(target.status,200,JSON.stringify(target));
 const bound=await srv.post('/api/admin/tournaments/'+encodeURIComponent(id)+'/satellite-target',{token:admin,body:{target_tournament_id:targetId}});
 assert.equal(bound.status,200,JSON.stringify(bound));
 }
 const t=()=>db.prepare('select * from tournaments where id=?').get(id);
 const guest=await srv.post('/api/auth/guest',{body:{}});assert.equal(guest.status,200);
 const u=guest.data.user,auth={token:guest.data.token};assert.ok(u.is_guest);
 const startingPlay=u.balance/100; // Use the ordinary guest welcome funds, without an admin/fixture grant.
 const beforeTickets=new Map([[u.id,u.tickets]]);
 // Isolate the selected slot from unrelated bot wallet activity in this sandbox.
 // By the server's clock: by this process's, a slow setup would start it with late registration already over.
 const due=new Date(serverNow()-2000).toISOString(),later=new Date(serverNow()+86400000).toISOString();
 db.exec('begin immediate');
 for(const table of ['tournaments','play_rotation_slots']){
  db.prepare('update '+table+' set start_at=? where id like ? and id<>?').run(later,'play-rotation-%',id);
  db.prepare('update '+table+' set start_at=? where id=?').run(due,id);
 } db.exec('commit');
 await until(()=>t().status==='running','satellite did not start');
 const bots=db.prepare('select u.id,u.tickets from users u join play_rotation_bots b on b.user_id=u.id join tourney_regs r on r.user_id=u.id where r.tournament_id=?').all(id);
 assert.equal(bots.length,6);for(const b of bots)beforeTickets.set(b.id,b.tickets);
 const detail=await srv.get(api,auth);assert.equal(detail.status,200);assert.equal(detail.data.tournament.id,id);assert.equal(detail.data.lateReg.open,true);const lobby=await srv.get('/api/tournaments',auth);assert.equal(lobby.data.tournaments.find(t=>t.id===id)?.status,'running');
 const unpaid=await srv.post(api+'/play',auth);assert.equal(unpaid.status,400);assert.equal(unpaid.data.error,'Register first');
 const priorHands=db.prepare('select count(*) n from hands where tournament_id=?').get(id).n;
 const reg=await srv.post(api+'/register',auth);assert.equal(reg.status,200,JSON.stringify(reg.data));
 assert.equal((await srv.get('/api/me',auth)).data.user.balance,u.balance-10000);
 const played=await srv.post(api+'/play',auth);assert.equal(played.status,200,JSON.stringify(played.data));assert.ok(played.data.tableId);
 socket=srv.socket(auth.token);await socket.opened;const acted=new Set();
 socket.ws.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='table_move'){socket.send({type:'join_table',tableId:m.tableId});return;}const s=m.state;if(m.type!=='state'||s.actor!==u.id)return;const k=s.id+':'+s.handNo+':'+s.turnNo;if(acted.has(k))return;acted.add(k);socket.send({type:'action',action:'allin',tableId:s.id,turnNo:s.turnNo,handNo:s.handNo});});
 socket.send({type:'join_table',tableId:played.data.tableId});
 await until(()=>t().status==='completed','satellite did not complete');
 const finished=await srv.get(api,auth);assert.equal(finished.status,200);assert.equal(finished.data.tournament.status,'completed');
 const rows=q=>db.prepare(q).all(id);
 const tx=rows('select x.user_id,u.nick,x.kind,x.amount,x.currency,x.reference,x.balance_after from transactions x join users u on x.user_id=u.id where tournament_id=? order by x.id');
 const hs=rows('select hand_id,hand_no,table_id,players,board,pot,result,actions,meta from hands where tournament_id=? order by id').map(h=>({...h,players:JSON.parse(h.players),result:JSON.parse(h.result),actions:JSON.parse(h.actions),meta:JSON.parse(h.meta)}));
 assert.ok(hs.length);assert.ok(hs.some(h=>h.players.some(p=>p.id===u.id&&p.inHand)),
  'Paid guest never played a saved hand: '+JSON.stringify({guest:u.id,assignedTable:played.data.tableId,priorHands,
   hands:hs.map(h=>({id:h.hand_id,table:h.table_id,players:h.players.filter(p=>p.inHand).map(p=>p.id),qualification:h.meta.qualification})),
   tickets:tx.filter(x=>x.currency==='TICKET')}));
 const opening=hs.find(h=>h.table_id==='tourney-'+id&&h.hand_no===1);assert.ok(opening,'Starting table hand is saved');
 assert.deepEqual(opening.players.filter(p=>p.inHand).map(p=>p.id).sort((a,b)=>a-b),bots.map(b=>b.id).sort((a,b)=>a-b),'All six paid bots play the opening hand');


 const expected=new Map(),remaining=new Map([...beforeTickets.keys()].map(k=>[k,1000]));let unassigned=0;
 for(const h of hs){
  const seats=h.players.filter(p=>p.inHand); const q=h.meta.qualification;
  const qualify=[],transfers=[];let unused=0;
  const onTable=seats.map(p=>({id:p.id,stack:p.stack,seat:p.seat})).sort((a,b)=>((a.seat-h.meta.button+5)%6)-((b.seat-h.meta.button+5)%6));
  for(const p of seats){
    const inferred=p.stack+p.totalBet-p.win;
    assert.ok(beforeTickets.has(p.id),'Unfunded player in '+h.hand_id);
    assert.equal(inferred,remaining.get(p.id),'Opening stack in '+h.hand_id);
  }
  while(onTable.some(p=>p.stack>=1800)){
   const winners=onTable.filter(p=>p.stack>=1800);let surplus=0;
   for(const p of winners){surplus+=p.stack-1800;p.stack=0;qualify.push(p.id);assert.ok(!expected.has(p.id));expected.set(p.id,h.hand_id);}
   const others=onTable.filter(p=>p.stack>0);if(!others.length){unused+=surplus;break;}
   others.forEach((p,i)=>{const n=Math.floor(surplus/others.length)+Number(i<surplus%others.length);p.stack+=n;if(n)transfers.push({id:p.id,amount:n});});
  }
  assert.deepEqual(q?.awards??[],qualify);assert.deepEqual(q?.transfers??[],transfers);assert.equal(q?.unassigned??0,unused);assert.equal(q?.removed??0,1800*qualify.length);unassigned+=unused;
  for(const p of onTable)remaining.set(p.id,p.stack);
 }
 const tickets=tx.filter(x=>x.kind==='satellite_win');assert.ok(expected.size);
 for(const x of tickets){assert.equal(x.amount,1);assert.equal(x.currency,'TICKET');assert.ok(expected.has(x.user_id));}
 assert.equal(new Set(tickets.map(x=>x.user_id)).size,tickets.length);
 assert.equal(tx.filter(x=>x.kind==='tourney_buyin').length,7);
 // A bot that won chips in an earlier event is granted only what its entry still lacks, so follow its whole
 // wallet: it starts empty, and every movement up to now is recorded.
 const wholeWallet=db.prepare("select user_id,kind,amount,currency,balance_after,tournament_id from transactions where user_id=? and currency in ('PLAY','USD') order by id");
 const chips=x=>x.currency==='USD'?x.amount/100:x.amount;
 db.exec('begin');
 for(const [pid,baseline] of beforeTickets){
  const wallet=db.prepare('select tickets,balance / 100 AS play_chips from users where id=?').get(pid);
  // Qualification awards one ticket and the automatic target redemption consumes it;
  // final balance must return to the exact pre-entry baseline.
  assert.equal(wallet.tickets,baseline+Number(expected.has(pid)&&!boundTarget));
  const isGuest=pid===u.id;let play=isGuest?startingPlay:0,granted=0;
  for(const x of isGuest?tx.filter(x=>x.user_id===pid):wholeWallet.all(pid)){
   if(x.tournament_id!==undefined&&x.tournament_id!==id){play+=chips(x);continue;}
   if(x.kind==='tourney_buyin'){assert.equal(x.currency,'PLAY');assert.equal(x.amount,-100);if(!isGuest)assert.equal(granted,Math.max(0,Math.ceil(100-(play-granted))),'Bot '+pid+' is granted what it lacks');}
   else if(x.kind==='bot_entry_grant'){assert.ok(!isGuest);assert.equal(x.currency,'PLAY');granted+=x.amount;}
   else if(x.kind!=='satellite_win'){assert.equal(x.amount,0);}
   if(x.currency==='PLAY'){play+=x.amount;assert.equal(x.balance_after,play);}
  }assert.equal(wallet.play_chips,play);
 }
 db.exec('commit');
 const residual=[...remaining.values()].reduce((s,n)=>s+n,0);const accounted=expected.size*1800+unassigned+residual;
 assert.equal(accounted,7000,'All seven starting stacks are accounted for');
 assert.equal(new Set(hs.flatMap(h=>h.players.filter(p=>p.inHand).map(p=>p.id))).size,7);
 assert.equal(tickets.length,expected.size);
 const hands=hs.map(h=>({id:h.hand_id,number:h.hand_no,table:h.table_id,board:h.board,pot:h.pot,actions:h.actions,players:h.players.map(({id,nick,inHand,stack,totalBet,win,seat})=>({id,nick,inHand,stack,totalBet,win,seat})),qualification:h.meta.qualification??null}));
 let destination=null;
 if(boundTarget){
 const qualifiers=[...expected.keys()].sort((a,b)=>a-b);
 const targetRegs=db.prepare('select user_id,entry_id from tourney_regs where tournament_id=? order by user_id').all(targetId);
 const receipts=db.prepare('select user_id,target_tournament_id,status,entry_id from satellite_target_receipts where source_tournament_id=? order by user_id').all(id);
 const redemptions=db.prepare("select user_id,kind,currency,amount,reference from transactions where tournament_id=? order by user_id").all(targetId);
 assert.ok(qualifiers.length,'The independently replayed hands must produce at least one qualifier');
 assert.equal(qualifiers.length,expected.size);
 assert.deepEqual(targetRegs.map(r=>r.user_id),qualifiers,'Every qualifying player is registered in the bound target');
 assert.deepEqual(receipts.map(r=>r.user_id),qualifiers);assert.ok(receipts.every(r=>r.target_tournament_id===targetId&&r.status==='registered'));
 assert.deepEqual(redemptions.map(r=>r.user_id),qualifiers);
 assert.ok(redemptions.every(r=>r.kind==='satellite_target_redeem'&&r.currency==='TICKET'&&r.amount===-1&&r.reference===`satellite:redeem:${id}`),'Target has exactly one redemption and no extra buy-in for each qualifier');
 for(const row of receipts)assert.equal(row.entry_id,targetRegs.find(r=>r.user_id===row.user_id).entry_id);
 // Keep unrelated live coverage writers outside the global retry audit.
 db.exec('BEGIN IMMEDIATE');
 try{
  const countBefore=db.prepare('select count(*) n from transactions').get().n;
  for(const userId of qualifiers)assert.deepEqual(registerSatelliteTarget(db,{userId,sourceTournamentId:id}),{status:'registered',targetTournamentId:targetId});
  assert.equal(db.prepare('select count(*) n from transactions').get().n,countBefore,'Retry creates no duplicate debit, credit or ticket');
  assert.deepEqual(db.prepare('select user_id,entry_id from tourney_regs where tournament_id=? order by user_id').all(targetId),targetRegs);
 }finally{db.exec('ROLLBACK');}
 destination={id:targetId,qualifiers,registrations:targetRegs,receipts,redemptions,retryIdempotent:true,noExtraBuyin:true};
 }
 if(boundTarget&&out){const snapshot=out+'.db';assert.ok(!fs.existsSync(snapshot),'Preserve prior disposable evidence');db.exec("VACUUM INTO '"+snapshot.replaceAll("'","''")+"'");execFileSync('python3',[fileURLToPath(new URL('./verify-holdem-hands.py',import.meta.url)),snapshot,id,'--mutation-check'],{stdio:'inherit'});}
 const report={commit:execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),destination,event:id,status:t().status,botCount:bots.length,entries:7,buyins:700,guest:{id:u.id,nick:u.nick,statusAtRegistration:'running',lateRegistrationOpen:true,windowMinutes:t().late_reg,registerHTTP:reg.status,playHTTP:played.status,table:played.data.tableId,priorHands,dealtHands:hands.filter(h=>h.players.some(p=>p.id===u.id&&p.inHand)).length},detailHTTP:detail.status,unpaidSeatHTTP:unpaid.status,qualificationCount:expected.size,accounted,ticketAwards:tickets.map(x=>({id:x.user_id,nick:x.nick,hand:expected.get(x.user_id),quantity:x.amount})),unassigned,residual,remaining:Object.fromEntries(remaining),finalHand:hands.at(-1),hands,ledger:tx};if(out)fs.writeFileSync(out,JSON.stringify(report,null,2));console.log(JSON.stringify({...report,hands:hands.length,ledger:undefined,finalHand:report.finalHand.id}));
}catch(error){
 if(out)fs.writeFileSync(out+'.failure.json',JSON.stringify({error:error.stack,event:db.prepare("select * from tournaments where id in(select id from play_rotation_slots where format='target') order by start_at limit 1").get(),hands:db.prepare('select * from hands order by id').all(),registrations:db.prepare('select * from tourney_regs').all(),transactions:db.prepare('select user_id,kind,amount,currency,tournament_id from transactions').all()},null,2));
 throw error;
}finally{if(socket)await socket.close();db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});}
