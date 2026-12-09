import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ninePaidFinishGroup } from './nine-paid-order.mjs';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';

let srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '200' } });
const db = new DatabaseSync(`${srv.dataDir}/ggpoker.db`); const event = 'flip-live-audit'; const api = `/api/tournaments/${event}`;
db.exec('PRAGMA busy_timeout = 5000');
const entrants=9,qualifiers=9;
const bots = []; const sockets = [];
try {
  const admin=await srv.login('admin','admin123');
  const created=await srv.post('/api/admin/tournaments',{token:admin,body:{preset:'play_flip_go',max_players:18,gtd:0,id:event,name:'Flip Go Audit',start_at:new Date(Date.now()+3600000).toISOString()}});
  assert.equal(created.status,200,JSON.stringify(created.data));assert.equal(created.data.id,event);
  for (let i = 0; i < entrants; i++) {
    const reg = await srv.post('/api/auth/register', { body: { login: `fliplive${i}`, nick: `Flip Live ${i}`, password: 'flip-live-password' } }); assert.equal(reg.status, 200, JSON.stringify(reg.data));
    db.prepare('UPDATE users SET balance=1000*100 WHERE id=?').run(reg.data.user.id);
    const joined = await srv.post(`${api}/register`, { token: reg.data.token, body:{flight:8,stacks:i===0?5:1} }); assert.equal(joined.status, 200, JSON.stringify(joined.data));
    bots.push({ ...reg.data, before: 1000 });
  }
  db.prepare("UPDATE tournaments SET start_at=?,late_reg=0 WHERE id=?").run(new Date(Date.now() - 66*60000).toISOString(), event);
  await sleep(700);
  let finalists=[];
  for(let tick=0;tick<500 && finalists.length<qualifiers;tick++){
    finalists=[];
    for(const bot of bots){
      const auth={token:bot.token};
      const state=await srv.get(api+'/flip-stage',auth);assert.equal(state.status,200,JSON.stringify(state.data));
      const v=state.data;
      if(v.stage==='go'){assert.equal(v.opponents,undefined);finalists.push(bot);continue;}
      assert.notEqual(v.stage,'discard');
    }
    if(finalists.length!==qualifiers)await sleep(80);
  }
  assert.equal(finalists.length,qualifiers);
  assert.equal((await srv.get(api)).data.bubble,4,'skipped Flip uses the regular nine-player bubble');
  assert.deepEqual((await srv.get(api)).data.tournament.flipEntries,{players:9,stacks:13,flightRegistrations:9,qualifiedPlayers:9,goQualifiers:9,directGo:true},'the skipped Flip field counts nine players, not paid places');
  const flightSummary=(await srv.get(api+'/flip-flights',{token:bots[0].token})).data.flights[7];
  assert.equal(flightSummary.phase,'completed');assert.equal(flightSummary.open,false);
  assert.deepEqual(flightSummary.summary,{players:9,stackPurchases:13,playersLeft:9,qualifiers:9,qualifyingChips:13000,stacks:{largest:5000,smallest:1000,average:1444,total:13000}});
  assert.deepEqual(flightSummary.qualifiedPlayers.map(p=>[p.id,p.chips]),bots.map((b,i)=>[b.user.id,i===0?5000:1000]));
  const connectFinalists=async()=>{for(const bot of finalists){
    const play=await srv.post(api+'/play',{token:bot.token});assert.ok(play.data.tableId,JSON.stringify(play.data));
    const sock=srv.socket(bot.token);sockets.push(sock);await sock.opened;
    const acted=new Set();sock.ws.on('message',raw=>{
      const m=JSON.parse(raw),st=m.state;
      if(m.type==='table_move'){sock.send({type:'join_table',tableId:m.tableId});return;}
      if(m.type!=='state'||st.actor!==bot.user.id)return;
      
      const key=st.id+':'+st.handNo+':'+st.turnNo;if(acted.has(key))return;acted.add(key);
      sock.send({type:'action',tableId:st.id,action:'allin',handNo:st.handNo,turnNo:st.turnNo});
    });
    sock.send({type:'join_table',tableId:play.data.tableId});
  }};
  await connectFinalists();
  // A large all-in field can still take many real showdown intervals. Detect
  // a stopped game independently of the total time it spends making progress.
  const progress=db.prepare("SELECT MAX(id) AS last FROM hands WHERE tournament_id=? AND table_id LIKE 'tourney-%'");
  let lastHand=null,idleSince=Date.now();
  const stopAt=idleSince+300000;
  while(Date.now()<stopAt){
    if(db.prepare('SELECT status FROM tournaments WHERE id=?').get(event).status==='completed')break;
    const {last}=progress.get(event);
    if(last!==lastHand){lastHand=last;idleSince=Date.now();}
    assert.ok(Date.now()-idleSince<90000,'Go stage stopped saving hands for 90 seconds');
    await sleep(200);
  }
  assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(event).status,'completed');

  const hands=db.prepare('SELECT * FROM hands WHERE tournament_id=? ORDER BY id').all(event);
  assert.ok(hands.length && hands.every(h=>!h.table_id.startsWith('flip:')));
  const ledger=db.prepare('SELECT user_id,kind,currency,amount FROM transactions WHERE tournament_id=? ORDER BY id').all(event);
  if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify({event,status:'awaiting payout verification',hands,ledger},null,2));
  const balances=new Map(bots.map((b,i)=>[b.user.id,i===0?5000:1000]));
  const eliminated=[];
  for(const h of hands){
    const group=[];
    for(const p of JSON.parse(h.players)){
      const before=balances.get(p.id);
      assert.equal(p.stack+p.totalBet-p.win,before);
      if(before>0 && p.stack===0)group.push({id:p.id,before,seat:p.seat});
      balances.set(p.id,p.stack);
    }
    eliminated.unshift(...ninePaidFinishGroup(group,JSON.parse(h.meta).button));
    assert.equal([...balances.values()].reduce((a,b)=>a+b,0),13000);
  }
  const survivors=[...balances].filter(([,n])=>n>0);assert.equal(survivors.length,1);assert.equal(survivors[0][1],13000);
  assert.ok(ledger.every(t=>t.currency==='PLAY'));assert.equal(ledger.filter(t=>t.amount<0).reduce((n,t)=>n-t.amount,0),1300);
  const credits=ledger.filter(t=>t.amount>0);assert.equal(credits.reduce((n,t)=>n+t.amount,0),1300);
  assert.equal(eliminated.length,8);
  const podium=[survivors[0][0],eliminated[0].id,eliminated[1].id];
  assert.deepEqual([...credits].sort((a,b)=>b.amount-a.amount).map(t=>[t.user_id,t.amount]),podium.map((id,i)=>[id,[650,390,260][i]]));
  const finished=(await srv.get(api)).data.players;
  const ranking=[survivors[0][0],...eliminated.map(p=>p.id)];
  assert.deepEqual(finished.map(p=>[p.id,p.rank,p.payout,p.finished]),ranking.map((id,i)=>[id,i+1,credits.filter(t=>t.user_id===id).reduce((n,t)=>n+t.amount,0),true]));
  for(const b of bots)assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(b.user.id).play_chips,1000+ledger.filter(t=>t.user_id===b.user.id).reduce((n,t)=>n+t.amount,0));
  assert.deepEqual((await srv.get(api+'/flip-flights',{token:bots[0].token})).data.flights[7].summary,flightSummary.summary,'Go settlement retains the flight qualification record');
  assert.deepEqual((await srv.get(api+'/flip-flights',{token:bots[0].token})).data.flights[7].qualifiedPlayers,flightSummary.qualifiedPlayers,'Go settlement retains each qualifying identity and carried stack');
  if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify({event,hands,ledger,flightSummary},null,2));
  console.log(JSON.stringify({entrants,stacks:13,flipHands:0,regularHands:hands.length,credits}));
}finally{await Promise.all(sockets.map(s=>s.close()));db.close();await srv.stop();}
