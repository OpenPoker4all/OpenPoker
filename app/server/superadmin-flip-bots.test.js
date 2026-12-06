import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {replayHoldem} from '../test-support/replay-rotation-hand.js';
import {startServer,sleep} from './test-helpers.js';

for(const inject of [false,true]) test(inject?'Flip Go retries a failed hand insert and runner-up credit':'SuperAdmin bot fill keeps the paid guest and charges eleven bots for the other seats',async()=>{
 let srv=await startServer({env:{DANGG_PLAY_ROTATION:'1',GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  const token=await srv.login('admin','admin123'),id='custom-flip-paid-guest';
  const guest=(await srv.post('/api/auth/guest',{body:{}})).data;
  const config={id,preset:'play_flip_go',fill_with_bots:true,start_at:new Date(Date.now()+3600000).toISOString()};
  assert.equal((await srv.post('/api/admin/tournaments',{token,body:config})).status,200);
  assert.equal((await srv.post('/api/tournaments/'+id+'/register',{token:guest.token,body:{flight:1,stacks:2}})).status,200);
  const due=new Date(Date.now()-70*60000).toISOString();
  db.exec('BEGIN IMMEDIATE');
  for(const name of ['tournaments','play_rotation_slots'])db.prepare('UPDATE '+name+' SET start_at=? WHERE id=?').run(due,id);
  db.exec('COMMIT');
  const status=()=>db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status;
  for(let i=0;i<100&&status()!=='running';i++)await sleep(100);
  assert.equal(status(),'running');
  const rows=db.prepare("SELECT x.user_id,x.amount,b.user_id IS NOT NULL AS bot FROM transactions x LEFT JOIN play_rotation_bots b ON b.user_id=x.user_id WHERE x.tournament_id=? AND kind='tourney_buyin'").all(id);
  assert.equal(new Set(rows.map(r=>r.user_id)).size,12);
  assert.equal(rows.filter(r=>r.user_id===guest.user.id&&!r.bot).length,2);
  assert.equal(rows.filter(r=>r.bot).length,11);
  assert.ok(rows.every(r=>r.amount===-100));
    await srv.stop('SIGTERM');
    const seen=new Set();
    if(inject){
      db.exec(`CREATE TRIGGER hand_fault BEFORE INSERT ON hands WHEN NEW.table_id='tourney-custom-flip-paid-guest' BEGIN SELECT RAISE(ABORT,'hand_fault'); END;
        CREATE TRIGGER runner_fault BEFORE INSERT ON transactions WHEN NEW.tournament_id='custom-flip-paid-guest' AND NEW.amount=566 AND NEW.kind IN ('tourney_win','tourney_payout') BEGIN SELECT RAISE(ABORT,'runner_fault'); END;`);
    }
    srv=await startServer({dataDir:srv.dataDir,env:{DANGG_PLAY_ROTATION:'1',GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100',NODE_OPTIONS:'--require='+JSON.stringify(fileURLToPath(new URL('./fixtures/flip-integration-clock.cjs',import.meta.url)))}});
    if(inject)srv.child.stderr.on('data',chunk=>{
      for(const name of ['hand_fault','runner_fault'])if(!seen.has(name)&&String(chunk).includes(name)){
        seen.add(name);
        db.exec('DROP TRIGGER '+name);
      }
    });
    for(let i=0;i<1400;i++){
      if(db.prepare('select status from tournaments where id=?').get(id).status==='completed')break;
      await sleep(50);
    }
    if(inject)assert.deepEqual([...seen],['hand_fault','runner_fault']);
    const history=db.prepare('SELECT hand_no FROM hands WHERE tournament_id=? AND table_id=? ORDER BY id').all(id,'tourney-'+id);
    assert.deepEqual(history.map(h=>h.hand_no),history.map((_,i)=>i+1),'every Go hand persisted once in sequence');
    const last=db.prepare('select players,result from hands where tournament_id=? and table_id=? order by id desc limit 1').get(id,'tourney-'+id);
    assert.ok(last,'scheduler bots reach Go');
    assert.ok(JSON.parse(last.players).some(p=>p.inHand&&p.isBot),'a real funded bot plays Go');
    assert.equal(db.prepare('select status from tournaments where id=?').get(id).status,'completed');
    const awards=db.prepare("select user_id,amount,currency,memo from transactions where tournament_id=? and kind in ('tourney_win','tourney_payout') order by amount desc").all(id);
    assert.deepEqual(awards.map(r=>r.amount),[734,566],JSON.stringify({awards,players:JSON.parse(last.players).map(p=>[p.id,p.isBot,p.inHand]),qualifiers:db.prepare("select user_id,stack from flip_players p join flip_event_tables t on t.session=p.session_id where t.event=? and p.state='qualified'").all(id)}));
    assert.deepEqual(JSON.parse(last.result).winners.map(w=>w.id),[awards[0].user_id]);
    const finalists=JSON.parse(last.players).filter(p=>p.inHand).map(p=>p.id);
    assert.deepEqual(finalists.sort((a,b)=>a-b),awards.map(r=>r.user_id).sort((a,b)=>a-b),'both payout recipients played the final hand');
    const qualifiers=db.prepare("select p.user_id id,sum(p.stack) chips from flip_players p join flip_event_tables t on t.session=p.session_id where t.event=? and p.state='qualified' group by p.user_id").all(id);
    let balances=new Map(qualifiers.map(q=>[q.id,q.chips]));
    const openingTotal=qualifiers.reduce((sum,q)=>sum+q.chips,0);
    const savedHands=db.prepare('select hand_no,hand_id,table_id,meta,players,pot,result from hands where tournament_id=? and table_id=? order by id').all(id,'tourney-'+id);
    for(const [index,hand] of savedHands.entries()){
      assert.equal(hand.hand_no,index+1,'consecutive saved Go hands');
      const seats=JSON.parse(hand.players).filter(p=>p.inHand);
      assert.equal(seats.length,2);
      assert.deepEqual(new Map(seats.map(p=>[p.id,p.stack+p.totalBet-p.win])),balances,'opening stacks match previous hand or qualifying flight');
      assert.equal(seats.reduce((sum,p)=>sum+p.totalBet,0),hand.pot);
      assert.equal(seats.reduce((sum,p)=>sum+p.win,0),hand.pot);
      assert.deepEqual(new Map(seats.filter(p=>p.win).map(p=>[p.id,p.win])),new Map(JSON.parse(hand.result).winners.map(w=>[w.id,w.amount])));
      const table=replayHoldem({...hand,players:seats,result:JSON.parse(hand.result),meta:JSON.parse(hand.meta)},balances);
      for(const seat of seats){
        assert.equal(table.seats[seat.seat].player.winAmount,seat.win,hand.hand_id+' computed pot recipient');
        assert.equal(table.seats[seat.seat].player.stack,seat.stack,hand.hand_id+' computed closing chips');
      }
      balances=new Map(seats.map(p=>[p.id,p.stack]));
    }
    assert.equal(balances.get(awards[0].user_id),openingTotal);
    assert.equal(balances.get(awards[1].user_id),0);
    assert.ok(awards.every(r=>r.currency==='PLAY'));
 }finally{db.close();await srv.stop();}
});
test('SuperAdmin can cancel a custom bot start before play and refund both guest stacks once',async()=>{
 const srv=await startServer({env:{DANGG_PLAY_ROTATION:'1',GGPOKER_FLIP_LIVE_ENABLED:'1'}});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  const token=await srv.login('admin','admin123'),id='custom-cancellable-bots';
  const guest=(await srv.post('/api/auth/guest',{body:{}})).data;
  const adminPost=body=>srv.post('/api/admin/tournaments',{token,body});
  assert.equal((await adminPost({id,preset:'play_flip_go',fill_with_bots:true})).status,200);
  assert.equal((await srv.post('/api/tournaments/'+id+'/register',{token:guest.token,body:{flight:1,stacks:2}})).status,200);
  assert.equal((await adminPost({id,delete:true})).status,200);
  const refunds=db.prepare("SELECT amount FROM transactions WHERE tournament_id=? AND user_id=? AND kind='tourney_refund'").all(id,guest.user.id);
  assert.deepEqual(refunds.map(x=>x.amount),[100,100]);
  assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status,'cancelled');
 }finally{db.close();await srv.stop();}
});
