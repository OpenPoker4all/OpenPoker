import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from './test-helpers.js';
test('unregistered guest can watch public Flip but cannot discard or read private tables',async()=>{
 const srv=await startServer({env:{GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  const guest=await srv.post('/api/auth/guest',{body:{}}),auth={token:guest.data.token};assert.ok(auth.token);
  const admin=await srv.login('admin','admin123');
  const created=await srv.post('/api/admin/tournaments',{token:admin,body:{preset:'play_flip_go',id:'spectator-public',name:'Flip watch',start_at:new Date(Date.now()+3600000).toISOString()}});assert.equal(created.status,200);
  db.exec("UPDATE tournaments SET status='running' WHERE id='spectator-public'");
  db.exec("INSERT INTO flip_event_state VALUES('spectator-public','multi');INSERT INTO flip_event_tables VALUES('spectator-public',1,1,'spectator-session');");
  const now=new Date().toISOString();db.prepare("INSERT INTO flip_sessions(id,state,deadline,created_at,updated_at,boards) VALUES('spectator-session','discard',?,?,?,'[\"secret boards\"]')").run(now,now,now);
  const entrantIds=[];
  for(const seat of [0,1]){
    const entrant=await srv.post('/api/auth/guest',{body:{}});
    entrantIds.push(entrant.data.user.id);
    db.prepare("INSERT INTO flip_players(session_id,user_id,seat,stack,state,hand) VALUES('spectator-session',?,?,1000,'active','[]')").run(entrant.data.user.id,seat);
  }
  assert.equal(new Set([guest.data.user.id,...entrantIds]).size,3);
  const read=await srv.get('/api/tournaments/spectator-public/watch',auth);assert.equal(read.status,200);assert.equal(read.data.flip.table.players[0].stack,1000);assert.ok(!JSON.stringify(read.data).includes('secret boards'));
  const detail=await srv.get('/api/tournaments/spectator-public',auth);assert.equal(detail.status,200);assert.equal(detail.data.tables.length,1);assert.equal(detail.data.tables[0].flipSession,'spectator-session');assert.equal(detail.data.tables[0].largest,1000);
  const selected=await srv.get('/api/tournaments/spectator-public/watch?session='+detail.data.tables[0].flipSession,auth);
  assert.equal(selected.status,200);
  assert.equal(selected.data.flip.table.session,detail.data.tables[0].flipSession);
  assert.deepEqual(selected.data.flip.table.players.map(p=>p.id),entrantIds);
  const before=db.prepare('SELECT count(*) n FROM transactions').get().n;
  assert.equal((await srv.post('/api/tournaments/spectator-public/flip-stage',{...auth,body:{sessionId:'spectator-session',round:1,index:0}})).status,403);
  assert.equal(db.prepare('SELECT count(*) n FROM transactions').get().n,before);
  db.exec("UPDATE tournaments SET private=1,owner_id=1 WHERE id='spectator-public'");assert.equal((await srv.get('/api/tournaments/spectator-public/watch',auth)).status,404);assert.equal((await srv.get('/api/tournaments/spectator-public',auth)).status,404);
 }finally{db.close();await srv.stop();}
});
