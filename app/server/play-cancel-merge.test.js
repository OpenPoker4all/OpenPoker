import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {registerFlipPlayStacks,refundFlipPlayEntries} from './flip-play-money.js';

test('upstream cancellation refunds every active Flip stack in PLAY once, including separate flights',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'play-cancel-'));
 process.env.GGPOKER_DATA=dir;
 const {db,refundTournamentEntries,registerTournamentEntry,refundUnderfilledTournament,settleGoDeal}=await import('./db.js');
 try{
  const uid=Number(db.prepare("INSERT INTO users(login,nick,password,balance,play_chips) VALUES('cancel-bot','Cancel Bot','',500000,0)").run().lastInsertRowid);
  db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,start_at,status,max_players,enabled) VALUES('cancel-flip','Cancel Flip','holdem','play_flip_go',100,10,?,'registering',18,1)").run(new Date(Date.now()+3600000).toISOString());
  const t=db.prepare("SELECT * FROM tournaments WHERE id='cancel-flip'").get();
  registerFlipPlayStacks(db,t.id,uid,1,5);
  registerFlipPlayStacks(db,t.id,uid,2,2);
  refundFlipPlayEntries(db,t.id,uid,2);
  registerFlipPlayStacks(db,t.id,uid,3,1);
  assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(uid).play_chips,4340);
  assert.equal(refundTournamentEntries(t),6,'refund all six active stacks, not just the latest award slot');
  assert.equal(refundTournamentEntries(t),0,'retry must not repeat any stack refund');
  assert.deepEqual({...db.prepare('SELECT balance,play_chips FROM users WHERE id=?').get(uid)},{balance:500000,play_chips:0});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND status<>'refunded'").get(t.id).n,0);
  const refunds=db.prepare("SELECT currency,amount FROM transactions WHERE tournament_id=? AND kind='tourney_refund'").all(t.id);
  assert.equal(refunds.length,8);assert.ok(refunds.every(r=>r.currency==='PLAY'&&r.amount===110));

  const satellite={...t,id:'cancel-satellite',ruleset:'play_target_satellite',mode:'SATELLITE'};
  db.prepare("INSERT INTO tournaments(id,name,buyin,fee,start_at,status,ruleset) VALUES(?,?,?,?,?,'registering',?)").run(satellite.id,'Satellite',100,10,t.start_at,satellite.ruleset);
  registerTournamentEntry(uid,satellite,'paid-satellite');
  assert.equal(refundUnderfilledTournament(satellite,()=>true),1);
  assert.equal(refundUnderfilledTournament(satellite,()=>true),0);
  assert.deepEqual({...db.prepare('SELECT balance,play_chips FROM users WHERE id=?').get(uid)},{balance:500000,play_chips:0});
  db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,start_at,status,max_players,enabled) VALUES('historic-flip','Historic Flip','holdem','play_flip_go',100,10,?,'registering',18,1)").run(t.start_at);
  registerFlipPlayStacks(db,'historic-flip',uid,1,1);
  db.prepare("UPDATE flip_play_entries SET status='consumed' WHERE tournament_id='historic-flip'").run();
  settleGoDeal('historic-flip',{awards:[{id:uid,amount:123}]});
  db.prepare("UPDATE tournaments SET status='completed' WHERE id='historic-flip'").run();
  const before=db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(uid).play_chips;
  const receipts=db.prepare("SELECT COUNT(*) n FROM transactions WHERE tournament_id='historic-flip'").get().n;
  for(const status of ['registering','running'])
   assert.throws(()=>db.prepare("UPDATE tournaments SET status=? WHERE id='historic-flip'").run(status),/new tournament ID/);
  assert.equal(db.prepare("SELECT status FROM tournaments WHERE id='historic-flip'").get().status,'completed');
  assert.equal(db.prepare("SELECT status FROM flip_play_entries WHERE tournament_id='historic-flip'").get().status,'consumed');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE tournament_id='historic-flip'").get().n,receipts);
  assert.throws(()=>db.prepare("DELETE FROM tournaments WHERE id='historic-flip'").run(),/Archive/);
  assert.throws(()=>db.prepare("UPDATE tournaments SET ruleset='' WHERE id='historic-flip'").run(),/identity/);
  db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,start_at,status,max_players,enabled) VALUES('fresh-flip','Fresh Flip','holdem','play_flip_go',100,10,?,'registering',18,1)").run(t.start_at);
  registerFlipPlayStacks(db,'fresh-flip',uid,1,1);
  assert.equal(refundTournamentEntries({...t,id:'fresh-flip'}),1,'an old event deal cannot settle a new event');
  assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(uid).play_chips,before);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
