import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer,sleep} from './test-helpers.js';

test('48 half-hour Flip starts reserve the paid guest before funding the remaining bot seats',{timeout:100000},async()=>{
  let srv=await startServer({env:{DANGG_PLAY_ROTATION:'1',DANGG_PLAY_ROTATION_FORMATS:'flip',GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}});
  const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');db.exec('PRAGMA busy_timeout=5000');
  try{
    // Private main also opens an immediate gap-cover event; this test checks the half-hour schedule.
    const slots=()=>db.prepare("SELECT t.* FROM tournaments t JOIN play_rotation_slots s ON s.id=t.id WHERE t.id NOT LIKE 'play-rotation-cover-%' ORDER BY t.start_at").all();
    for(let i=0;i<60&&!slots().length;i++)await sleep(100);
    const rows=slots();assert.equal(rows.length,48);
    rows.forEach((r,i)=>{assert.equal(r.ruleset,'play_flip_go');assert.equal(Date.parse(r.start_at)%1800000,0);if(i)assert.equal(Date.parse(r.start_at)-Date.parse(rows[i-1].start_at),1800000);});
    const {id}=rows[2],guest=(await srv.post('/api/auth/guest',{body:{}})).data;
    const purchase=await srv.post('/api/tournaments/'+id+'/register',{token:guest.token,body:{flight:1,stacks:2}});
    assert.equal(purchase.status,200,JSON.stringify(purchase.data));
    const due=new Date(Date.now()-70*60000).toISOString();
    db.exec('BEGIN IMMEDIATE');
    for(const table of ['tournaments','play_rotation_slots'])db.prepare('UPDATE '+table+' SET start_at=? WHERE id=?').run(due,id);
    db.exec('COMMIT');
    for(let i=0;i<100&&!db.prepare('select 1 from flip_event_tables where event=?').get(id);i++)await sleep(100);
    const charges=db.prepare("select user_id,amount from transactions where tournament_id=? and kind='tourney_buyin'").all(id);
    assert.equal(charges.length,13);
    const bots=db.prepare('select b.user_id from play_rotation_bots b join tourney_regs r on r.user_id=b.user_id where r.tournament_id=?').all(id);
    assert.equal(bots.length,11);assert.ok(bots.every(b=>b.user_id!==guest.user.id));
    assert.deepEqual(charges.filter(c=>c.user_id===guest.user.id).map(c=>c.amount),[-100,-100]);
    const hero=db.prepare('select p.purchased_stack from flip_players p join flip_event_tables t on t.session=p.session_id where t.event=? and p.user_id=?').get(id,guest.user.id);
    assert.equal(hero.purchased_stack,2000);
    await srv.stop('SIGTERM');
    srv=await startServer({dataDir:srv.dataDir,env:{DANGG_PLAY_ROTATION:'1',GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100',NODE_OPTIONS:'--require='+JSON.stringify(fileURLToPath(new URL('./fixtures/flip-integration-clock.cjs',import.meta.url)))}});
    for(let i=0;i<1400;i++){
      if(db.prepare('select status from tournaments where id=?').get(id).status==='completed')break;
      await sleep(50);
    }
    const last=db.prepare('select players,result from hands where tournament_id=? and table_id=? order by id desc limit 1').get(id,'tourney-'+id);
    assert.ok(last,'scheduler bots reach Go');
    assert.ok(JSON.parse(last.players).some(p=>p.inHand&&p.isBot),'a real funded bot plays Go');
    assert.equal(db.prepare('select status from tournaments where id=?').get(id).status,'completed');
    const awards=db.prepare("select user_id,amount,currency,memo from transactions where tournament_id=? and kind in ('tourney_win','tourney_payout') order by amount desc").all(id);
    const qualifiers=db.prepare("select t.flight,p.user_id from flip_players p join flip_event_tables t on t.session=p.session_id where t.event=? and p.state='qualified' order by t.flight").all(id);
    assert.deepEqual(qualifiers.map(q=>q.flight),[1,2,3,5,7,8]);
    assert.deepEqual(awards.map(r=>r.amount),[375,309,247,185,123,61]);
    assert.deepEqual(awards.map(r=>r.user_id).sort((a,b)=>a-b),qualifiers.map(q=>q.user_id).sort((a,b)=>a-b));
    assert.deepEqual([...new Set(JSON.parse(last.result).winners.map(w=>w.id))],[awards[0].user_id]);
    const finalists=JSON.parse(last.players).filter(p=>p.inHand).map(p=>p.id);
    assert.ok(finalists.length>=2,'at least two finalists played the final hand');
    assert.deepEqual(finalists.sort((a,b)=>a-b),awards.slice(0,finalists.length).map(r=>r.user_id).sort((a,b)=>a-b),'top recipients played the final hand');
    assert.ok(awards.every(r=>r.currency==='PLAY'));
    const detail=await srv.get('/api/tournaments/'+id);
    assert.equal(detail.status,200);
    const finished=detail.data.players;
    assert.deepEqual(finished.map(p=>p.id).sort((a,b)=>a-b),[guest.user.id,...bots.map(b=>b.user_id)].sort((a,b)=>a-b));
    assert.deepEqual(finished.slice(0,6).map(p=>[p.rank,p.id,p.payout]),awards.map((a,i)=>[i+1,a.user_id,a.amount]));
    assert.ok(finished.every(p=>p.finished));
    assert.ok(finished.slice(6).every(p=>p.payout===0));
    assert.equal(finished.filter(p=>p.isBot).length,11);
  }finally{db.close();await srv.stop();}
});
