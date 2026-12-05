import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer,sleep} from './test-helpers.js';

function insert(db,id,status){
 db.prepare(`INSERT INTO tournaments(id,name,game,buyin,fee,start_at,status,format)
 VALUES(?,?,'holdem',0,0,?,?,'NLH')`).run(id,id,new Date(Date.now()-86400000).toISOString(),status);
}

test('a lobby request supplies running coverage before a delayed scheduler tick',async()=>{
 const srv=await startServer({env:{GGPOKER_SHOWCASE_TOURNAMENTS:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});
 try{
  const list=await srv.get('/api/tournaments');
  const rows=list.data.tournaments.filter(t=>t.id.startsWith('showcase-')&&t.status==='running');
  assert.ok(rows.length>0,'visitors must not wait for the next keeper tick');
  const late=rows.find(t=>t.late_reg>0);
  assert.ok(late,'a running event must offer late registration');
  const detail=await srv.get('/api/tournaments/'+late.id);
  assert.equal(detail.data.lateReg.open,true);
  assert.ok(detail.data.players.length>0,'the event has real bot seats');
  const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try{
   db.exec("UPDATE tournaments SET late_reg=0 WHERE id LIKE 'showcase-plo-%' AND status='running'");
   const partial=await srv.get('/api/tournaments');
   const plo=partial.data.tournaments.find(t=>t.id.startsWith('showcase-plo-')&&t.status==='running'&&t.late_reg>0);
   assert.ok(plo,'repair one missing format even when other games still have late registration');
   assert.equal((await srv.get('/api/tournaments/'+plo.id)).data.lateReg.open,true);
   db.exec("UPDATE tournaments SET status='completed' WHERE id LIKE 'showcase-nlh-%' AND status='running' AND late_reg=0");
   const withoutRunning=await srv.get('/api/tournaments');
   const nlhRunning=withoutRunning.data.tournaments.find(t=>t.id.startsWith('showcase-nlh-')&&t.status==='running'&&t.late_reg===0);
   assert.ok(nlhRunning,'repair the post-late Running phase while late registration remains open');
   db.exec("UPDATE tournaments SET late_reg=0 WHERE id LIKE 'showcase-%' AND status='running'");
  }finally{db.close();}
  const refreshed=await srv.get('/api/tournaments');
  assert.ok(refreshed.data.tournaments.some(t=>t.status==='running'&&t.late_reg>0),'replace closed late registration even when another event still runs');
 }finally{await srv.stop();}
});

test('empty historical running rows do not masquerade as Live cards; detail remains available',async()=>{
 const srv=await startServer();const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  insert(db,'showcase-nlh-orphan','running');
  const list=await srv.get('/api/tournaments');
  assert.ok(!list.data.tournaments.some(t=>t.id==='showcase-nlh-orphan'));
  const detail=await srv.get('/api/tournaments/showcase-nlh-orphan');
  assert.equal(detail.status,200);
  assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get('showcase-nlh-orphan').status,'running','do not invent a final result');
 }finally{db.close();await srv.stop();}
});

test('completed showcase history survives the keeper beyond the former three-hour deletion window',async()=>{
 const srv=await startServer({env:{GGPOKER_SHOWCASE_TOURNAMENTS:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  insert(db,'showcase-nlh-history','completed');
  await sleep(350);
  assert.equal((await srv.get('/api/tournaments/showcase-nlh-history')).status,200);
  assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get('showcase-nlh-history').status,'completed');
 }finally{db.close();await srv.stop();}
});
