import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';
test('guest and account can enter and take a seat during late registration; a later guest is refused',async()=>{
  const s=await startServer();const db=new DatabaseSync(s.dataDir+'/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const id='late-guest-audit', route='/api/tournaments/'+id;
    db.prepare("INSERT INTO tournaments(id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg) VALUES(?,?,'holdem',0,0,0,?,'running',60,0,10000,10,30)").run(id,id,new Date(Date.now()-60000).toISOString());
    const guest=()=>s.post('/api/auth/guest',{body:{}});
    const account=await s.post('/api/auth/register',{body:{login:'late_account',nick:'Late Account',password:'pass12345'}});
    for(const entrant of [account,await guest()]){
      assert.equal(entrant.status,200);
      const auth={token:entrant.data.token};assert.equal((await s.post(route+'/register',auth)).status,200);
      assert.ok((await s.post(route+'/play',auth)).data.tableId);
    }
    db.prepare("UPDATE tournaments SET start_at=? WHERE id=?").run(new Date(Date.now()-31*60000).toISOString(),id);
    const refused=await s.post(route+'/register',{token:(await guest()).data.token});
    assert.equal(refused.status,400);assert.match(refused.data.error,/late registration closed/i);
    assert.equal(db.prepare('SELECT count(*) n FROM tourney_regs WHERE tournament_id=?').get(id).n,2);
  } finally {db.close();await s.stop();}
});

test('paid target-stack guests keep their own late window instead of generic ITM closure',async()=>{
 const s=await startServer(),db=new DatabaseSync(s.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  const id='late-target-play-audit',route='/api/tournaments/'+id;
  db.prepare("INSERT INTO tournaments(id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,mode,ruleset,ticket,play_money) VALUES(?,?,'holdem',100,0,0,?,'running',60,0,1000,10,30,'SATELLITE','play_target_satellite','target_stack:1800',1)").run(id,id,new Date(Date.now()-60000).toISOString());
  for(let i=0;i<2;i++){
   const entrant=await s.post('/api/auth/guest',{body:{}});assert.equal(entrant.status,200);
   const uid=entrant.data.user.id;
   const auth={token:entrant.data.token};
   const registered=await s.post(route+'/register',auth);assert.equal(registered.status,200,JSON.stringify(registered.data));
   assert.equal((await s.get('/api/me',auth)).data.user.balance,entrant.data.user.balance-10000,'ordinary welcome funds cover paid late satellite entry');
   assert.ok((await s.post(route+'/play',auth)).data.tableId);
   assert.equal(db.prepare("SELECT amount FROM transactions WHERE tournament_id=? AND user_id=? AND currency='PLAY' AND kind='tourney_buyin'").get(id,uid).amount,-100);
  }
  assert.equal(db.prepare('SELECT itm_closed FROM tournaments WHERE id=?').get(id).itm_closed,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(id).n,2);
 }finally{db.close();await s.stop();}
});
