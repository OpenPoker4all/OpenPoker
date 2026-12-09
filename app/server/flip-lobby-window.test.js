import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from './test-helpers.js';

test('running Flip lobby reports later bookable flights and the final cutoff',async()=>{
 const srv=await startServer({env:{GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  const id='flight-clock',token=await srv.login('admin','admin123');
  assert.equal((await srv.post('/api/admin/tournaments',{token,body:{id,preset:'play_flip_go'}})).status,200);
  const setStart=ms=>db.prepare("UPDATE tournaments SET status='running',start_at=? WHERE id=?").run(new Date(ms).toISOString(),id);
  const start=Date.now()-60000;setStart(start);
  const late=(await srv.get('/api/tournaments/'+id)).data.lateReg;
  assert.equal(late.open,true);assert.equal(late.endsAt,start+55*60000);
  setStart(Date.now()-56*60000);
  assert.equal((await srv.get('/api/tournaments/'+id)).data.lateReg.open,false);
  setStart(start);
  const guest=(await srv.post('/api/auth/guest',{body:{}})).data.user;
  db.prepare('INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES(?,?,?)').run(id,guest.id,'legacy-single-entry');
  assert.equal((await srv.get('/api/tournaments/'+id)).data.lateReg.open,false,'a legacy single-entry event stays closed after its start');
 }finally{db.close();await srv.stop();}
});
