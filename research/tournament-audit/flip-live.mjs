import './audit-clock.cjs';
import {retryResetGet} from './audit-get.mjs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';

const replayEnvironment={GGPOKER_TOURNEY_SCHEDULER_MS:'200',NODE_OPTIONS:[process.env.NODE_OPTIONS,'--require '+JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs',import.meta.url)))].filter(Boolean).join(' ')};
let auditGetRetries=0;
async function startAuditServer(options){
 const server=await startServer(options);
 server.get=retryResetGet(server.get,route=>{auditGetRetries++;console.warn('Audit GET reset; repeating read once:',route);});
 return server;
}
let srv = await startAuditServer({env:replayEnvironment});
const db = new DatabaseSync(`${srv.dataDir}/ggpoker.db`); const event = 'flip-live-audit'; const api = `/api/tournaments/${event}`;
// Match the test harness: the scheduler may briefly own the disposable database.
db.exec('PRAGMA busy_timeout = 5000');
const configured=process.argv.includes('--configured-prizes');
const configuredSpec={version:1,tables:[{qualifiers:2,pool:1200,bands:[{from:1,to:1,amount:700},{from:2,to:2,amount:500}]}]};
const three=process.argv.includes('--three');
const five400=process.argv.includes("--five-400");
const fifteen101745=process.argv.includes('--field15-101745');
const field14=process.argv.includes('--field14-5000');
const field44_5720=process.argv.includes('--field44-5720');
const five=five400 || process.argv.includes("--five");
const nine = process.argv.includes("--nine");
const large=process.argv.includes('--field76')?76:process.argv.includes('--field68')?68:process.argv.includes('--field46')?46:field14?14:(fifteen101745||process.argv.includes('--field15'))?15:process.argv.includes('--field24')?24:(field44_5720||process.argv.includes('--field44'))?44:0;
const flights=large===76?[73,73,73,73,65,65,65,65]:large===68?[65,65,65,65,57,57,57,57]:large===46?[45,45,45,45,45,45,33,33]:large===14?[40,40,25]:large===15?[45,45,24]:large===24?[45,45,45,45]:large===44?[45,45,45,45,33,33,33,33]:[];
const flightFor=i=>{let seats=0;return 1+flights.findIndex(n=>(seats+=n)>i)};
const guarantee=large===76?12500:three?102600:large===68?10000:large===46?6491:large===14?5000:large===15?(fifteen101745?101745:20000):large===24?36528:large===44?(field44_5720?5720:6538):five?(five400?40000:186200):process.argv.includes("--guarantee")?(nine?58710:3000):0;
// Keep the observed large-field pools exact rather than scaling them.
// Ten-chip entries remain below the configured 14-, 44/5720-, 68- and 76-place guarantees.
const entryBuyin=(field14||field44_5720||large>=68)?10:100;
const entryFee=(field14||field44_5720||large>=68)?1:0;
const entrants=large?flights.reduce((a,b)=>a+b):five?16:nine?24:12, qualifiers=three?3:large || (five?5:nine?9:2);
function expectedBonus(cards, bought){
  const values=new Set(cards.map(c=>c.v));
  const flush=new Set(cards.map(c=>c.s)).size===1;
  const straight=values.size===3 && (Math.max(...values)-Math.min(...values)===2 || [14,2,3].every(v=>values.has(v)));
  return bought*(straight && flush?4:values.size===1?3:straight || flush?2:0);
}
const bots = []; const sockets = [];
try {
  const admin=await srv.login('admin','admin123');
  const created=await srv.post('/api/admin/tournaments',{token:admin,body:{preset:'play_flip_go',...(configured?{go_prize_tables:configuredSpec}:{}),max_players:large===76?80:large===68?72:large?45:18,...((field14||field44_5720||large>=68)?{buyin:entryBuyin,fee:1}:{}),gtd:guarantee,id:event,name:'Flip Go Audit',start_at:new Date(Date.now()+3600000).toISOString()}});
  assert.equal(created.status,200,JSON.stringify(created.data));assert.equal(created.data.id,event);
  for (let i = 0; i < entrants; i++) {
    const reg = await srv.post('/api/auth/register', { body: { login: `fliplive${i}`, nick: `Flip Live ${i}`, password: 'flip-live-password' } }); assert.equal(reg.status, 200, JSON.stringify(reg.data));
    db.prepare('UPDATE users SET balance=1000*100 WHERE id=?').run(reg.data.user.id);
    const joined = await srv.post(`${api}/register`, { token: reg.data.token, body:{flight:large?flightFor(i):(nine || five || three) && i>=10 ? 2+Math.floor((i-10)/2) : 1,stacks:1} }); assert.equal(joined.status, 200, JSON.stringify(joined.data));
    bots.push({ ...reg.data, before: 1000 });
  }
  db.prepare("UPDATE tournaments SET start_at=?,late_reg=0 WHERE id=?").run(new Date(Date.now() - 66*60000).toISOString(), event);
  await sleep(700);
  let finalists=[];
  for(let tick=0;tick<2500 && finalists.length<qualifiers;tick++){
    finalists=[];
    for(const bot of bots){
      const auth={token:bot.token};
      const state=await srv.get(api+'/flip-stage',auth);assert.equal(state.status,200,JSON.stringify(state.data));
      const v=state.data;
      if(v.showdown){
        const settled=JSON.parse(db.prepare('SELECT results FROM flip_rounds WHERE session_id=? AND round_no=?').get(v.sessionId,v.showdown.round).results);
        assert.deepEqual(v.showdown.boards.map(b=>b.cards),settled.boards.map(b=>b.map(c=>c.r+c.s)));
        const seats=db.prepare('SELECT user_id,seat FROM flip_players WHERE session_id=? ORDER BY seat').all(v.sessionId);
        for(const [i,board] of v.showdown.boards.entries()){
          const expected=seats.map(p=>({seat:p.seat+1,amount:settled.gains.filter(g=>g.board===i && g.id===p.user_id).reduce((n,g)=>n+g.amount,0)})).filter(p=>p.amount>0);
          assert.deepEqual(board.awards.filter(p=>p.amount>0),expected);
        }
        assert.equal(v.showdown.boards.flatMap(b=>b.awards).concat(v.showdown.returns).reduce((n,a)=>n+a.amount,0),settled.pot);
      }
      // Payout replays compress only the isolated presentation hold; --real-timing
      // exercises the unchanged production clock through the final settlement.
      if(v.stage==='showdown'&&!process.argv.includes('--real-timing'))db.prepare('UPDATE flip_sessions SET discard_opens_at=?,deadline=? WHERE id=?').run(new Date().toISOString(),new Date(Date.now()+30000).toISOString(),v.sessionId);
      if(v.stage==='go'){assert.equal(v.opponents,undefined);finalists.push(bot);continue;}
      if(v.stage!=='discard'||v.submitted)continue;
      assert.equal(v.hand.length,3);
      assert.equal(v.nick,bot.user.nick);
      assert.equal(v.seat,db.prepare('SELECT seat FROM flip_players WHERE session_id=? AND user_id=?').get(v.sessionId,bot.user.id).seat);
      const others = db.prepare("SELECT p.seat,u.nick,p.hand,p.stack,p.purchased_stack FROM flip_players p JOIN users u ON u.id=p.user_id WHERE p.session_id=? AND p.user_id<>? AND p.state='active' ORDER BY p.seat").all(v.sessionId,bot.user.id);
      assert.deepEqual(v.opponents,others.map(p=>({seat:p.seat,nick:p.nick,hand:JSON.parse(p.hand),stack:p.stack,bonus:expectedBonus(JSON.parse(p.hand),p.purchased_stack)})));
      const post=await srv.post(api+'/flip-stage',{...auth,body:{sessionId:v.sessionId,round:v.round,index:2}});
      assert.ok([200,409].includes(post.status),JSON.stringify(post.data));
    }
    if(finalists.length!==qualifiers)await sleep(80);
  }
  assert.equal(finalists.length,qualifiers);
  const dealing=process.argv.includes('--deal');
  let dealReceipt=null;
  const restart=process.argv.includes('--restart');
  let holdAfterPayment=restart;
  if(dealing)for(const bot of finalists){
    const r=await srv.post(api+'/go-deal',{token:bot.token,body:{action:'request'}});
    assert.equal(r.status,200,JSON.stringify(r.data));
  }
  const connectFinalists=async()=>{for(const bot of finalists){
    const play=await srv.post(api+'/play',{token:bot.token});assert.ok(play.data.tableId,JSON.stringify(play.data));
    const sock=srv.socket(bot.token);sockets.push(sock);await sock.opened;
    const acted=new Set();sock.ws.on('message',raw=>{
      const m=JSON.parse(raw),st=m.state;
      if(m.type==='table_move'){sock.send({type:'join_table',tableId:m.tableId});return;}
      if(m.type!=='state'||st.actor!==bot.user.id)return;
      if(holdAfterPayment && dealReceipt)return;
      const key=st.id+':'+st.handNo+':'+st.turnNo;if(acted.has(key))return;acted.add(key);
      sock.send({type:'action',tableId:st.id,action:dealing && !dealReceipt?'call':'allin',handNo:st.handNo,turnNo:st.turnNo});
    });
    sock.send({type:'join_table',tableId:play.data.tableId});
  }};
  await connectFinalists();
  if(dealing){
    let offer=null;
    for(let i=0;i<160 && !offer;i++){
      offer=(await srv.get(api+'/go-deal',{token:finalists[0].token})).data.offer;
      if(!offer)await sleep(100);
    }
    assert.ok(offer,'expected a paused table with a deal offer');
    for(const [i,bot] of finalists.entries()){
      const r=await srv.post(api+'/go-deal',{token:bot.token,body:{action:'accept',offerId:offer.id}});
      assert.equal(r.status,200,JSON.stringify(r.data));dealReceipt=r.data.completed;
      assert.equal(!!dealReceipt,i===finalists.length-1);
    }
    assert.equal(db.prepare("SELECT status FROM tournaments WHERE id=?").get(event).status,'running');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM transactions WHERE tournament_id=? AND kind='tourney_deal'").get(event).n,qualifiers);
  }
  if(restart){
    assert.ok(dealReceipt);
    await Promise.all(sockets.splice(0).map(s=>s.close()));
    const dataDir=srv.dataDir;
    await srv.stop('SIGTERM');
    srv=await startAuditServer({dataDir,env:replayEnvironment});
    for(const bot of finalists){
      const r=await srv.get(api+'/go-deal',{token:bot.token});
      assert.equal(r.status,200,JSON.stringify(r.data));assert.deepEqual(r.data.completed,dealReceipt);
      const duplicate=await srv.post(api+'/go-deal',{token:bot.token,body:{action:'accept',offerId:dealReceipt.id}});
      assert.equal(duplicate.status,409);
    }
    holdAfterPayment=false;
    await connectFinalists();
  }
  // A large all-in field can still take many real showdown intervals. Detect
  // a stopped game independently of the total time it spends making progress.
  const progress=db.prepare("SELECT MAX(id) AS last FROM hands WHERE tournament_id=? AND table_id LIKE 'tourney-%'");
  let lastHand=null,idleSince=Date.now(),runningResultsChecks=0;
  const stopAt=idleSince+300000;
  while(Date.now()<stopAt){
    if(db.prepare('SELECT status FROM tournaments WHERE id=?').get(event).status==='completed')break;
    const {last}=progress.get(event);
    if(last!==lastHand){
      lastHand=last;idleSince=Date.now();
      const before=db.prepare('SELECT MAX(id) id FROM transactions WHERE tournament_id=?').get(event).id;
      const detail=(await srv.get(api)).data;
      const credits=db.prepare("SELECT user_id,SUM(amount) amount FROM transactions WHERE tournament_id=? AND currency='PLAY' AND amount>0 AND kind IN ('tourney_win','tourney_payout','tourney_deal') GROUP BY user_id").all(event);
      const after=db.prepare('SELECT MAX(id) id FROM transactions WHERE tournament_id=?').get(event).id;
      if(detail.tournament.status==='running' && before===after){
        const finished=detail.players.filter(p=>p.finished);
        assert.equal(new Set(detail.players.map(p=>p.id)).size,detail.players.length,'Running Go lists each player once');
        // Deal credits are paid to active finalists; only elimination prizes
        // establish that a recipient should already have a finishing place.
        for(const credit of credits){
          if(dealReceipt?.awards.some(a=>a.id===credit.user_id))continue;
          assert.ok(finished.some(p=>p.id===credit.user_id),'Every paid finisher must appear in the running lobby');
        }
        for(const p of finished){
          assert.equal(p.stack,0);assert.equal(p.table,null);
          assert.equal(p.payout,credits.find(c=>c.user_id===p.id)?.amount||0,'Running Go displays the credited prize');
          assert.ok(p.rank>detail.playersLeft,'Finish ranks stay below the surviving field');
        }
        if(credits.length)runningResultsChecks++;
      }
    }
    assert.ok(Date.now()-idleSince<90000,'Go stage stopped saving hands for 90 seconds');
    await sleep(200);
  }
  assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(event).status,'completed');
  if(large)assert.ok(runningResultsChecks>0,'Large Go field must expose paid finishers before completion');
  const ledger=db.prepare('SELECT user_id,kind,currency,amount FROM transactions WHERE tournament_id=? ORDER BY id').all(event);
  const prizes=ledger.filter(r=>r.amount>0);
  assert.equal(prizes.length,qualifiers);assert.equal(ledger.filter(r=>r.kind==='tourney_buyin').length,entrants);
  assert.ok(ledger.every(r=>r.currency==='PLAY'));
  for(const row of ledger.filter(r=>r.kind==='tourney_buyin'))assert.equal(row.amount,-entryBuyin-entryFee);
  assert.equal(ledger.reduce((s,r)=>s+r.amount,0),Math.max(0,guarantee-entrants*entryBuyin)-entrants*entryFee);
  for(const bot of bots)assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(bot.user.id).play_chips,1000+ledger.filter(r=>r.user_id===bot.user.id).reduce((s,r)=>s+r.amount,0));
  const qualifierRounds=db.prepare('SELECT f.flight,f.table_no,r.round_no,r.boards,r.results FROM flip_rounds r JOIN flip_event_tables f ON r.session_id=f.session WHERE f.event=? ORDER BY f.flight,r.round_no').all(event).map(r=>({flight:r.flight,table:r.table_no,seats:JSON.parse(r.results).seats,round:r.round_no,boards:JSON.parse(r.boards),winners:JSON.parse(r.results).winners}));
  const finalHands=db.prepare("SELECT table_id,players,meta,hand_no,board,pot,actions,result FROM hands WHERE tournament_id=? AND table_id LIKE 'tourney-%' ORDER BY id").all(event);
  assert.equal(db.prepare("SELECT count(*) n FROM hands WHERE tournament_id=? AND table_id LIKE 'flip:%'").get(event).n,qualifierRounds.length);
  assert.ok(qualifierRounds.length>=2&&finalHands.length>0);
  assert.deepEqual([...new Set(qualifierRounds.map(r=>r.table))].sort((a,b)=>a-b),large===76?[1,2,3,4,5,6,7,8,9,10]:large===68?[1,2,3,4,5,6,7,8,9]:large===14?[1,2,3,4,5]:large?[1,2,3,4,5,6]:[1,2]);
  const savedFlipHands=db.prepare("SELECT hand_id,pot,result,actions,meta FROM hands WHERE tournament_id=? AND table_id LIKE 'flip:%' ORDER BY id").all(event);
  for(const row of savedFlipHands){
    const actions=JSON.parse(row.actions),seats=JSON.parse(row.meta).settledSeats;
    assert.equal(seats.length,actions.length);
    for(const seat of seats){
      const three=[...seat.kept,actions.find(a=>a.id===seat.id).card];
      const ranks=three.map(c=>'23456789TJQKA'.indexOf(c[0])).sort((a,b)=>a-b);
      const flush=new Set(three.map(c=>c[1])).size===1;
      const straight=new Set(ranks).size===3 && (ranks[2]-ranks[0]===2 || ranks.join(',')==='0,1,12');
      const extra=flush && straight?4:new Set(ranks).size===1?3:flush || straight?2:0;
      assert.equal(seat.bonus,extra*seat.purchasedStack);
      assert.equal(seat.committed,seat.stackBeforeBonus+seat.bonus);
    }
    const result=JSON.parse(row.result);
    const total=seats.reduce((n,p)=>n+p.committed,0);
    assert.equal(result.totalCommitted,total);
    assert.equal(row.pot+result.returns.reduce((n,r)=>n+r.amount,0),total);
    assert.equal(row.pot,result.winners.reduce((n,w)=>n+w.amount,0));
  }
  const carried=new Map();
  const tableKey=r=>r.flight+":"+r.table;
  for(const key of new Set(qualifierRounds.map(tableKey))){
    const hands=qualifierRounds.filter(r=>tableKey(r)===key);
    const balances=new Map(hands[0].seats.map(p=>[p.id,1000]));
    for(const hand of hands){
      for(const p of hand.seats){assert.equal(p.stackBeforeBonus,balances.get(p.id));assert.equal(p.stack,p.stackBeforeBonus+p.bonus);}
      assert.equal(hand.seats.reduce((a,p)=>a+p.stack,0),hand.winners.reduce((a,p)=>a+p.stack,0));
      balances.clear();for(const p of hand.winners)balances.set(p.id,p.stack);
    }
    assert.equal(balances.size,1);for(const [id,n] of balances)carried.set(id,n);
  }
  const goEnd=JSON.parse(finalHands.at(-1).players), balances=new Map(carried);
  for(const hand of finalHands){
    const players=JSON.parse(hand.players);
    assert.equal(players.reduce((n,p)=>n+p.totalBet-p.win,0),0,'Go hand lost chips');
    for(const p of players){
      assert.equal(p.stack+p.totalBet-p.win,balances.get(p.id),'incorrect stack carried between Go hands');
      balances.set(p.id,p.stack);
    }
  }
  assert.equal([...balances.values()].filter(n=>n>0).length,1);
  const meanStack=[...carried.values()].reduce((a,b)=>a+b,0)/carried.size;
  const opening=JSON.parse(finalHands[0].meta).blinds;
  assert.ok(opening.ante>0 && opening.sb*2===opening.bb);
  assert.ok(opening.bb===200 || opening.bb<=meanStack/40);
  const champion=goEnd.find(p=>p.stack>0);
  assert.equal(champion.stack,[...carried.values()].reduce((a,b)=>a+b,0));
  assert.equal(carried.size,qualifiers);
  // Hands from different tables can share one elimination decision. The group
  // is captured before places are assigned; derive the order from raw seats.
  if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify({event,status:'awaiting payout verification',finalHands,qualifierRounds,ledger}));
  const busted=[];
  for(const hand of finalHands){
    const {button,goBustGroup,tableSeats}=JSON.parse(hand.meta);
    for(const p of JSON.parse(hand.players)){
      const start=p.stack+p.totalBet-p.win;
      if(p.stack!==0 || start<=0)continue;
      assert.ok(Number.isInteger(goBustGroup) && tableSeats>0,`missing elimination group for player ${p.id} at ${hand.table_id} hand ${hand.hand_no}`);
      const flight=Number(hand.table_id.replace('tourney-'+event,'').replace('-','')||0);
      busted.push({id:p.id,start,group:goBustGroup,flight,seat:(p.seat-button-1+tableSeats)%tableSeats});
    }
  }
  busted.sort((a,b)=>b.group-a.group || b.start-a.start || a.seat-b.seat || a.flight-b.flight || String(a.id).localeCompare(String(b.id)));
  const ranking=[champion.id,...busted.map(p=>p.id)];
  assert.equal(ranking.length,qualifiers);
  const completedDetail=(await srv.get(api)).data;
  let page=completedDetail.playersPage;
  while(page.hasMore){
    const offset=completedDetail.players.length;
    const next=(await srv.get(api+'?playersOffset='+offset)).data;
    assert.equal(next.playersPage.snapshot,completedDetail.playersPage.snapshot);
    assert.equal(next.playersPage.offset,offset);
    assert.ok(next.players.length>0,'standings pagination must advance');
    completedDetail.players.push(...next.players);
    page=next.playersPage;
  }
  assert.equal(completedDetail.players.length,page.total);
  const paidIds=[...new Set(ledger.filter(x=>x.kind==='tourney_buyin').map(x=>x.user_id))];
  assert.deepEqual(completedDetail.players.map(p=>p.id).sort((a,b)=>a-b),paidIds.sort((a,b)=>a-b));
  for(const p of completedDetail.players.filter(p=>!ranking.includes(p.id))){
    assert.deepEqual([p.rank,p.payout,p.finished],[null,0,true]);
    const exits=qualifierRounds.filter(h=>h.seats.some(s=>s.id===p.id)&&!h.winners.some(w=>w.id===p.id&&w.stack>0));
    assert.ok(exits.length);
    assert.deepEqual([...p.finish.matchAll(/Flight ([A-H]), hand (\d+)/g)].map(m=>[m[1],Number(m[2])]),
      exits.map(h=>[String.fromCharCode(64+h.flight),h.round]));
    assert.match(p.finish,/Did not qualify$/);
  }
  assert.deepEqual(completedDetail.players.filter(p=>ranking.includes(p.id)).map(p=>[p.id,p.rank,p.payout,p.finished]),ranking.map((id,i)=>[id,i+1,ledger.filter(x=>x.user_id===id&&['tourney_win','tourney_payout','tourney_deal'].includes(x.kind)).reduce((n,x)=>n+x.amount,0),true]));
  const pool=Math.max(guarantee,entrants*entryBuyin);
  const awards=configured?[700,500]:large===14?[973,785,638,519,422,343,278,226,184,149,132,117,117,117]:large===76?[1609,1271,1024,825,665,536,431,348,280,225,192,164,164,...Array(4).fill(140),...Array(4).fill(119),...Array(4).fill(102),...Array(8).fill(87),...Array(8).fill(74),...Array(16).fill(63),...Array(19).fill(54)]:large===68?[1394,1083,862,687,547,436,347,276,220,175,150,129,129,...Array(4).fill(111),...Array(4).fill(95),...Array(4).fill(81),...Array(8).fill(70),...Array(8).fill(60),...Array(27).fill(51)]:large===46?(()=>{const weights=[1080,825,640,497,385,299,232,180,140,108,96,85,85,...Array(4).fill(75),...Array(4).fill(67),...Array(4).fill(59),...Array(8).fill(53),...Array(13).fill(47)];const amounts=weights.map(w=>Math.floor(w*pool/6491));const order=weights.map((_,i)=>i).sort((a,b)=>(weights[b]*pool%6491)-(weights[a]*pool%6491)||a-b);for(const i of order.slice(0,pool-amounts.reduce((a,b)=>a+b,0)))amounts[i]++;return amounts})():three?[43371,33442,25787]:large===15?(fifteen101745?[19812,15940,12831,10328,8314,6692,5387,4336,3490,2809,2594,2395,2395,2211,2211]:[3901,3133,2522,2030,1634,1315,1058,852,686,552,509,470,470,434,434]):large===24?[6625,5240,4149,3285,2601,2059,1630,1291,1022,809,719,640,640,...Array(4).fill(569),...Array(7).fill(506)]:large===44?(field44_5720?[971,738,571,442,342,265,205,158,122,95,84,75,75,...Array(4).fill(67),...Array(4).fill(60),...Array(4).fill(53),...Array(8).fill(48),...Array(11).fill(43)]:(()=>{const cents=[1103,844,653,505,391,303,234,181,140,108,97,86,86,...Array(4).fill(77),...Array(4).fill(69),...Array(4).fill(61),...Array(8).fill(55),...Array(11).fill(49)];const shares=cents.map(x=>Math.floor(x*pool/6538));const order=cents.map((v,i)=>i).sort((i,j)=>(cents[j]*pool%6538)-(cents[i]*pool%6538)||i-j);for(const i of order.slice(0,pool-shares.reduce((a,b)=>a+b,0)))shares[i]++;return shares})()):five?(five400?[12589,9706,7484,5771,4450]:[58597,45182,34840,26865,20716]):nine?(guarantee?[12703,10411,8537,6999,5739,4706,3858,3163,2594]:[519,426,349,286,235,192,158,129,106]):(guarantee?[1694,1306]:[678,522]);
  assert.equal(awards.reduce((a,b)=>a+b,0),pool);
  for(const hand of finalHands)assert.deepEqual(JSON.parse(hand.meta).goAwards,awards);
  if(qualifiers>9)assert.ok(finalHands.some(hand=>JSON.parse(hand.meta).tableSeats===9),'large Go field must save a nine-seat final-table hand');
  if(dealing){
    // Independent oracle for the small bot field: enumerate finish orders.
    const field=dealReceipt.players, equity=field.map(()=>0);
    function visit(order,left,probability){
      if(!left.length){order.forEach((seat,i)=>{equity[seat]+=probability*awards[i]});return;}
      const chips=left.reduce((n,seat)=>n+field[seat].stack,0);
      for(const seat of left)visit([...order,seat],left.filter(i=>i!==seat),probability*field[seat].stack/chips);
    }
    visit([],field.map((_,i)=>i),1);
    const expected=equity.map(v=>Math.floor(v+1e-9));
    const order=expected.map((_,i)=>i).sort((i,j)=>Math.round(((equity[j]-expected[j])-(equity[i]-expected[i]))*1e8)||i-j);
    for(const i of order.slice(0,pool-expected.reduce((s,v)=>s+v,0)))expected[i]++;
    field.forEach((p,i)=>{const row=prizes.find(r=>r.user_id===p.id);assert.equal(row.kind,'tourney_deal');assert.equal(row.amount,expected[i]);});
  }else ranking.forEach((id,i)=>assert.equal(prizes.find(p=>p.user_id===id)?.amount,awards[i]));
  if(dealing){
    const report=await srv.get('/api/admin/tournaments/'+event+'/audit',{token:admin});
    assert.equal(report.status,200);assert.deepEqual(report.data.goDeal,dealReceipt);
    assert.deepEqual(dealReceipt.placePrizes,awards);
    assert.equal(report.data.hands.find(h=>h.table_id.startsWith('tourney-')).meta.goDealId,dealReceipt.id);
    for(const prize of dealReceipt.awards){
      const credits=report.data.walletEntries.filter(r=>r.user_id===prize.id && r.amount>0);
      assert.equal(credits.length,1);assert.equal(credits[0].amount,prize.amount);
    }
  }
  const trace={auditGetRetries,event,dealReceipt,runningResultsChecks,ranking,awards,savedFlipHands,qualifierRounds,finalHands,ledger};if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(trace,null,2));
  console.log(JSON.stringify({auditGetRetries,entries:entrants,rounds:qualifierRounds.length,goHands:finalHands.length,prizes:prizes.map(r=>r.amount)}));
}catch(error){
  if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify({auditGetRetries,event,status:'failed',error:error.message,roomState:JSON.parse(db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state||'null'),ledger:db.prepare('SELECT id,user_id,kind,currency,amount,reference,memo FROM transactions WHERE tournament_id=? ORDER BY id').all(event),goBustGroups:db.prepare('SELECT event,player,group_no FROM go_bust_groups WHERE event=? ORDER BY group_no,player').all(event),savedGoHands:db.prepare("SELECT id,hand_no,table_id,players,meta,result FROM hands WHERE tournament_id=? AND table_id LIKE 'tourney-%' ORDER BY id").all(event)},null,2));
  throw error;
}finally {await Promise.all(sockets.map(s=>s.close()));db.close();await srv.stop();}
