import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from './test-helpers.js';

test('closed flights preview Go payouts by distinct qualifier, including a repeat flight winner',async()=>{
 const srv=await startServer({env:{GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db'),id='closed-flight-payouts';
 try{
  const admin=await srv.login('admin','admin123');
  assert.equal((await srv.post('/api/admin/tournaments',{token:admin,body:{id,preset:'play_flip_go',buyin:100,fee:0,start_at:new Date(Date.now()+3600000).toISOString()}})).status,200);
  const a=(await srv.post('/api/auth/guest',{body:{}})).data,b=(await srv.post('/api/auth/guest',{body:{}})).data;
  for(const [flight,guest,stacks] of [[1,a,5],[2,b,5],[3,a,4]]){
   assert.equal((await srv.post('/api/tournaments/'+id+'/register',{token:guest.token,body:{flight,stacks}})).status,200);
   db.prepare('INSERT INTO flip_event_tables(event,flight,table_no,session) VALUES(?,?,1,?)').run(id,flight,'s'+flight);
   db.prepare("INSERT INTO flip_players(session_id,user_id,seat,hand,stack,state) VALUES(?,?,0,'[]',?,'qualified')").run('s'+flight,guest.user.id,stacks*1000);
  }
  db.prepare("UPDATE tournaments SET status='running',start_at=?,entrants=13 WHERE id=?").run(new Date(Date.now()-56*60000).toISOString(),id);
  const detail=(await srv.get('/api/tournaments/'+id)).data;
  assert.deepEqual(detail.players.map(p=>[p.id,p.stack,p.flipStatus]),[[a.user.id,9000,'Qualified'],[b.user.id,5000,'Qualified']]);
  assert.equal(detail.playersLeft,2);
  assert.equal(detail.prizePool,1400);assert.equal(detail.placesPaid,2);
  assert.deepEqual(detail.payouts,[{place:1,amount:790},{place:2,amount:610}]);
  db.prepare("UPDATE flip_players SET state='eliminated',stack=0 WHERE user_id=?").run(b.user.id);
  const afterBust=(await srv.get('/api/tournaments/'+id)).data;
  assert.equal(afterBust.playersLeft,1);
  assert.deepEqual(afterBust.players.map(p=>[p.id,p.stack,p.flipStatus]),[[a.user.id,9000,'Qualified'],[b.user.id,0,'Eliminated']]);
  db.prepare("UPDATE flip_players SET state='qualified',stack=5000 WHERE user_id=?").run(b.user.id);
  db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(id);
  const credit=db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,tournament_id) VALUES(?,?,'PLAY',?,10000,?,?)");
  credit.run(a.user.id,'tourney_win',700,'winner',id);
  credit.run(a.user.id,'tourney_deal',50,'deal',id);
  credit.run(b.user.id,'tourney_payout',650,'finished 2nd',id);
  const settled=(await srv.get('/api/tournaments/'+id)).data;
  assert.deepEqual(settled.payouts,[{place:1,amount:750},{place:2,amount:650}]);
  assert.deepEqual(settled.settledAwards.map(p=>[p.id,p.amount]),[[a.user.id,750],[b.user.id,650]]);
  assert.equal(settled.placesPaid,2);assert.equal(settled.bubble,null);
 }finally{db.close();await srv.stop();}
});
