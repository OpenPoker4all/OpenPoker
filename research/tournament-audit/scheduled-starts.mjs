// Real scheduler smoke: move one test event of each type to the current tick.
// No human driver is connected. The signup database, slots and wallets are disposable.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {startServer,sleep} from '../../app/server/test-helpers.js';
const srv=await startServer({env:{DANGG_PLAY_ROTATION:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}}),db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
db.exec('PRAGMA busy_timeout = 5000');
try{
 for(let i=0;i<80&&!db.prepare('SELECT count(*) n FROM play_rotation_slots').get().n;i++)await sleep(100);
 const all=db.prepare('SELECT * FROM play_rotation_slots ORDER BY start_at').all();
 assert.equal(all.length,48);
 const sample=all.slice(0,3);assert.equal(new Set(sample.map(s=>s.format)).size,3);
 const now=new Date(Date.now()-1000).toISOString();
 db.exec('BEGIN IMMEDIATE');
 for(const s of sample){
  db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(now,s.id);
  db.prepare('UPDATE play_rotation_slots SET start_at=? WHERE id=?').run(now,s.id);
 }
 db.exec('COMMIT');
 let results=[];
 for(let i=0;i<700;i++){
  await sleep(200);
  results=sample.map(s=>({format:s.format,status:db.prepare('SELECT status FROM tournaments WHERE id=?').get(s.id).status,
   debits:db.prepare("SELECT count(*) n FROM transactions WHERE tournament_id=? AND kind='tourney_buyin' AND currency='PLAY'").get(s.id).n,
   hands:db.prepare('SELECT count(*) n FROM hands WHERE tournament_id=?').get(s.id).n}));
  if(results.every(r=>r.hands>0))break;
 }
 assert.deepEqual(results.map(r=>r.debits).sort((a,b)=>a-b),[6,12,18],JSON.stringify(results));assert.ok(results.every(r=>r.hands>0),JSON.stringify(results));
 const guest=await srv.post('/api/auth/guest',{body:{}}),auth={token:guest.data.token};
 db.prepare('UPDATE users SET balance=100*100 WHERE id=?').run(guest.data.user.id);
 const target=sample.find(s=>s.format==='target');
 if(db.prepare('SELECT status FROM tournaments WHERE id=?').get(target.id).status==='running'){
  const reg=await srv.post('/api/tournaments/'+target.id+'/register',auth);assert.equal(reg.status,200,JSON.stringify(reg.data));
  const play=await srv.post('/api/tournaments/'+target.id+'/play',auth);assert.ok(play.data.tableId,JSON.stringify(play.data));
 }
 console.log(JSON.stringify(results));
}finally{db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true})}
