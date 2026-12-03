import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer,sleep} from './test-helpers.js';

test('SuperAdmin bot fill keeps the paid guest and charges eleven bots for the other seats',async()=>{
 const srv=await startServer({env:{DANGG_PLAY_ROTATION:'1',GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 try{
  const token=await srv.login('admin','admin123'),id='custom-flip-paid-guest';
  const guest=(await srv.post('/api/auth/guest',{body:{}})).data;
  const config={id,preset:'play_flip_go',fill_with_bots:true,start_at:new Date(Date.now()+3600000).toISOString()};
  assert.equal((await srv.post('/api/admin/tournaments',{token,body:config})).status,200);
  assert.equal((await srv.post('/api/tournaments/'+id+'/register',{token:guest.token,body:{flight:1,stacks:2}})).status,200);
  const due=new Date(Date.now()-1000).toISOString();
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
 }finally{db.close();await srv.stop();}
});

test('running Flip lobby reports later bookable flights and the final cutoff',async()=>{
 const srv=await startServer({env:{GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 try{
  const id='flight-clock',token=await srv.login('admin','admin123');
  assert.equal((await srv.post('/api/admin/tournaments',{token,body:{id,preset:'play_flip_go'}})).status,200);
  const setStart=ms=>db.prepare("UPDATE tournaments SET status='running',start_at=? WHERE id=?").run(new Date(ms).toISOString(),id);
  const start=Date.now()-60000;setStart(start);
  const late=(await srv.get('/api/tournaments/'+id)).data.lateReg;
  assert.equal(late.open,true);assert.equal(late.endsAt,start+55*60000);
  setStart(Date.now()-56*60000);
  assert.equal((await srv.get('/api/tournaments/'+id)).data.lateReg.open,false);
 }finally{db.close();await srv.stop();}
});
