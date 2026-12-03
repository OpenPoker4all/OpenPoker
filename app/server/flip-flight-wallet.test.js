import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
test('each purchased, refunded and rebooked stack keeps its own PLAY receipt', async () => {
process.env.GGPOKER_DATA=fs.mkdtempSync(path.join(os.tmpdir(),'flip-entry-'));
try {
const {db, recordTournamentPrize}=await import('./db.js'), m=await import('./flip-play-money.js');
const uid=Number(db.prepare("insert into users(login,nick,password,balance) values('audit207','audit207','unused',200000)").run().lastInsertRowid);
const id='audit207';db.prepare("insert into tournaments(id,name,game,ruleset,buyin,fee,start_at,status,enabled,max_players) values(?,?,'holdem','play_flip_go',100,10,?,'registering',1,12)").run(id,id,new Date(Date.now()+3600000).toISOString());
m.registerFlipPlayFlights(db,id,uid,[1,3],2);
m.refundFlipPlayEntries(db,id,uid,1);
m.registerFlipPlayFlights(db,id,uid,[1],1);
const rows=db.prepare('select x.amount,x.balance_after,x.currency,x.user_id,x.kind,e.flight from transactions x left join flip_play_entries e on x.session_id=e.id where x.tournament_id=? order by x.id').all(id);
assert.deepEqual(rows.map(r=>r.flight),[1,1,3,3,1,1,1]);
assert.deepEqual(rows.map(r=>r.amount),[-110,-110,-110,-110,110,110,-110]);
let running=2000; for(const r of rows){running+=r.amount;assert.equal(r.balance_after,running);assert.equal(r.user_id,uid);assert.equal(r.currency,'PLAY');}
assert.equal(db.prepare('select balance from users where id=?').get(uid).balance,running*100);
assert.equal(db.prepare('select entrants from tournaments where id=?').get(id).entrants,2);
assert.equal(db.prepare("select count(*) n from flip_play_entries where tournament_id=? and status='paid'").get(id).n,3);
assert.equal(db.prepare("select count(*) n from flip_play_entries where currency='PLAY'").get().n,5);
const event=db.prepare('select * from tournaments where id=?').get(id);
const list=m.withPaidFlipPools(db,[event,{...event,id:'legacy'},{...event,ruleset:'other'}]);
assert.deepEqual(list.map(t=>t.prizePool),[300,undefined,undefined]);
assert.equal(m.paidFlipPrizePool(db,event),300,'three active buy-ins fund the pool, two refunded stacks and fees do not');
db.prepare("update flip_play_entries set status='consumed' where tournament_id=? and status='paid'").run(id);
assert.equal(m.paidFlipPrizePool(db,event),300);
assert.equal(m.paidFlipPrizePool(db,{...event,gtd:500}),500);
assert.equal(recordTournamentPrize(uid,id,'tourney_win',300,'Flip win'),true);
assert.equal(recordTournamentPrize(uid,id,'tourney_win',300,'Flip win'),false);
const award=db.prepare("select currency,amount,balance_after from transactions where tournament_id=? and kind='tourney_win'").get(id);
assert.deepEqual({...award},{currency:'PLAY',amount:300,balance_after:1970});
assert.equal(db.prepare('select balance from users where id=?').get(uid).balance,197000);
db.close();
} finally {fs.rmSync(process.env.GGPOKER_DATA,{recursive:true,force:true});}
});
