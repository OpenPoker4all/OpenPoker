import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer,sleep} from './test-helpers.js';

function insert(db,id,status){
 db.prepare(`INSERT INTO tournaments(id,name,game,buyin,fee,start_at,status,format)
 VALUES(?,?,'holdem',0,0,?,?,'NLH')`).run(id,id,new Date(Date.now()-86400000).toISOString(),status);
}

test('a lobby request supplies a joinable running tournament before a delayed scheduler tick',async()=>{
 const srv=await startServer({env:{GGPOKER_SHOWCASE_TOURNAMENTS:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});
 try{
  const running=async()=>(await srv.get('/api/tournaments')).data.tournaments.filter(t=>t.id.startsWith('showcase-')&&t.status==='running');
  const first=await running();
  assert.equal(first.length,1,'visitors must not wait for the next keeper tick, and get one event, not one per game');
  assert.ok(first[0].late_reg>0,'the running event offers late registration');
  const detail=await srv.get('/api/tournaments/'+first[0].id);
  assert.equal(detail.data.lateReg.open,true);
  assert.ok(detail.data.players.length>0,'the event has real bot seats');
  const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try{
   db.exec("UPDATE tournaments SET status='completed' WHERE id LIKE 'showcase-%' AND status='running'");
  }finally{db.close();}
  const next=await running();
  assert.equal(next.length,1,'when every running event has finished, the next visitor finds a new one');
  assert.notEqual(next[0].id,first[0].id);
  assert.equal((await srv.get('/api/tournaments/'+next[0].id)).data.lateReg.open,true);
  assert.equal((await running()).length,1,'another lobby request starts nothing more while one runs');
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
