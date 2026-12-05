import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from './test-helpers.js';

test('admin compatibility Play Money adjustments use integer hundredths and cannot double-apply aliases',async()=>{
 const srv=await startServer(),db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  const token=await srv.login('admin','admin123');
  const guest=await srv.post('/api/auth/guest',{body:{}}),id=guest.data.user.id;
  db.prepare('UPDATE users SET balance=71 WHERE id=?').run(id);
  const set=body=>srv.post('/api/admin/users/'+id,{token,body:{action:'set',...body}});
  const result=await set({play_chips:1});
  assert.equal(result.status,200,JSON.stringify(result.data));
  assert.equal(db.prepare('SELECT balance FROM users WHERE id=?').get(id).balance,100);
  const receipt=db.prepare("SELECT currency,amount,balance_after FROM transactions WHERE user_id=? AND kind='admin_set' ORDER BY id DESC LIMIT 1").get(id);
  assert.deepEqual({...receipt},{currency:'USD',amount:29,balance_after:100});
  assert.equal((await set({balance:71,play_chips:0.71})).status,200,'canonical hundredths take precedence over a redundant compatibility view');
  assert.equal(db.prepare('SELECT balance FROM users WHERE id=?').get(id).balance,71);
  assert.equal((await set({play_chips:1})).status,200);
  const current=(await srv.get('/api/me',{token:guest.data.token})).data.user;
  assert.equal(current.balance,100);assert.equal(current.play_chips,1);
 }finally{db.close();await srv.stop();}
});
