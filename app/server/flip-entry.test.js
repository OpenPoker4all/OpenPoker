import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {startServer} from './test-helpers.js';
import {createFlipEvents} from './flip-events.js';
import {createFlipSessionStore} from './flip-session.js';

test('five stacks occupy one seat, refunds allow rebooking, and registration closes per flight',async()=>{
  const srv=await startServer(),db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try{
    const path='/api/tournaments/flip-entry-test';
    db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,max_players,start_at,status,enabled) VALUES('flip-entry-test','Flight entries','holdem','play_flip_go',100,10,9,?,'registering',1)").run(new Date(Date.now()+3600000).toISOString());
    const users=[];
    for(let i=0;i<10;i++){
      const r=await srv.post('/api/auth/register',{body:{login:'flightentry'+i,nick:'Entry '+i,password:'disposable-pass'}});
      assert.equal(r.status,200);users.push(r.data);db.prepare('UPDATE users SET balance=550*100 WHERE id=?').run(r.data.user.id);
    }
    const timetable=(await srv.get(path+'/flip-flights',{token:users[0].token})).data;
    const cutoff=timetable.flights[7].closesAt;
    assert.equal(timetable.goAt,cutoff+300000,'spectator receives the Go Stage start');
    assert.equal((await srv.get(path)).data.tournament.entry_closes_at,cutoff,'detail exposes the same flight cutoff');
    assert.equal((await srv.get('/api/tournaments',{token:users[0].token})).data.tournaments.find(t=>t.id==='flip-entry-test').entry_closes_at,cutoff,'list and detail agree');
    const buy=(i,flight,stacks)=>srv.post(path+'/register',{token:users[i].token,body:{flight,stacks}});
    const balance=i=>db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(users[i].user.id).play_chips;
    const flights=async()=> (await srv.get(path+'/flip-flights',{token:users[0].token})).data.flights;
    assert.equal((await buy(0,1,5)).status,200);
    assert.deepEqual((await flights())[0].qualifiedPlayers,[],'Purchased stacks alone do not qualify a player');
    assert.deepEqual((await flights())[0].summary,{players:1,stackPurchases:5,playersLeft:1,qualifiers:0,qualifyingChips:0,stacks:{largest:5000,smallest:5000,average:5000,total:5000}});
    assert.deepEqual((await srv.get(path)).data.tournament.flipEntries,{players:1,stacks:5,flightRegistrations:1,qualifiedPlayers:0,goQualifiers:null});
    assert.deepEqual((await srv.get(path)).data.payouts,[],'no invented paid places before qualification');
    assert.equal((await buy(0,2,1)).status,400);assert.equal(balance(0),0);
    assert.equal((await srv.post(path+'/unregister',{token:users[0].token})).status,200);
    assert.equal(balance(0),550);
    assert.equal((await flights())[0].summary.stackPurchases,0,'Refunded purchases leave the flight totals');
    assert.deepEqual((await srv.get(path)).data.tournament.flipEntries,{players:0,stacks:0,flightRegistrations:0,qualifiedPlayers:0,goQualifiers:null},'refunded stacks do not count');
    assert.equal((await buy(0,1,5)).status,200);assert.equal((await flights())[0].stacks,5);
    for(let i=1;i<9;i++)assert.equal((await buy(i,1,1)).status,200);
    assert.deepEqual((await flights())[0].summary,{players:9,stackPurchases:13,playersLeft:9,qualifiers:0,qualifyingChips:0,stacks:{largest:5000,smallest:1000,average:1444,total:13000}});
    assert.equal((await flights())[0].open,false);
    assert.equal((await buy(9,1,1)).status,409);assert.equal(balance(9),550);
    db.prepare("UPDATE tournaments SET start_at=?,status='running' WHERE id='flip-entry-test'").run(new Date(Date.now()-1000).toISOString());
    assert.equal((await buy(9,2,2)).status,200);assert.equal(balance(9),330);
  } finally{db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});}
});

test('flight summaries retain purchased chips separately from played qualifying stacks without revealing cards',async()=>{
  const srv=await startServer(),db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try{
    const id='flight-summary',path='/api/tournaments/'+id;
    db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,max_players,start_at,status,enabled) VALUES(?, 'Summary flight','holdem','play_flip_go',100,0,9,?,'registering',1)").run(id,new Date(Date.now()+3600000).toISOString());
    const users=[];
    for(let i=0;i<2;i++){
      const r=await srv.post('/api/auth/register',{body:{login:'summaryflight'+i,nick:'Summary '+i,password:'disposable-pass'}});assert.equal(r.status,200);users.push(r.data);
      db.prepare("UPDATE users SET balance=1000*100,country=' ro ' WHERE id=?").run(r.data.user.id);
      assert.equal((await srv.post(path+'/register',{token:r.data.token,body:{flight:1,stacks:i+1}})).status,200);
    }
    const store=createFlipSessionStore(db),session=store.create(users.map((u,i)=>({userId:u.user.id,stack:(i+1)*1000})));
    db.prepare('INSERT INTO flip_event_tables VALUES(?,?,?,?)').run(id,1,1,session);
    db.prepare("UPDATE flip_players SET stack=0,state='eliminated' WHERE session_id=?").run(session);
    db.prepare("UPDATE flip_players SET stack=7000,state='qualified' WHERE session_id=? AND user_id=?").run(session,users[1].user.id);
    db.prepare("UPDATE flip_sessions SET state='finalized' WHERE id=?").run(session);
    const response=await srv.get(path+'/flip-flights',{token:users[0].token});assert.equal(response.status,200);
    const flight=response.data.flights[0];
    assert.deepEqual(flight.qualifiedPlayers,[{rank:1,id:users[1].user.id,nick:'Summary 1',country:'RO',chips:7000}]);
    assert.deepEqual(response.data.flights[1].qualifiedPlayers,[],'A flight cannot borrow another flight’s qualifier');
    assert.equal(flight.phase,'completed');assert.equal(flight.open,false,'A started flight cannot reopen because its start time is edited');
    assert.deepEqual(flight.summary,{players:2,stackPurchases:3,playersLeft:1,qualifiers:1,qualifyingChips:7000,stacks:{largest:7000,smallest:7000,average:7000,total:7000}});
    assert.ok(!JSON.stringify(response.data).includes('hand'),'No cards in public flight summary');
    assert.equal(response.data.flights[1].summary.stackPurchases,0,'Other flights are isolated');
    assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(users[0].user.id).play_chips,900,'Reading statistics never credits qualification to wallet');
    assert.equal((await srv.get(path+'/flip-flights')).status,401,'Qualifier identities require authentication');
    const outside=await srv.post('/api/auth/register',{body:{login:'outsideflight',nick:'Outside flight',password:'disposable-pass'}});
    assert.equal(outside.status,200);
    db.prepare('UPDATE tournaments SET private=1,owner_id=? WHERE id=?').run(users[0].user.id,id);
    assert.equal((await srv.get(path+'/flip-flights',{token:outside.data.token})).status,404,'A private flight does not expose its qualifiers to outsiders');
  }finally{db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});}
});

test('a multi-flight purchase debits all selected flights once or rolls back every entry',async()=>{
  const srv=await startServer(),db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try{
    const id='flip-batch-entry',path='/api/tournaments/'+id;
    db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,max_players,start_at,status,enabled) VALUES(?, 'Batch flights','holdem','play_flip_go',100,10,9,?,'registering',1)").run(id,new Date(Date.now()+3600000).toISOString());
    const r=await srv.post('/api/auth/register',{body:{login:'batchflight',nick:'Batch flight',password:'disposable-pass'}});assert.equal(r.status,200);
    const uid=r.data.user.id,token=r.data.token;
    const balance=()=>db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(uid).play_chips;
    const purchase=(flights,stacks)=>srv.post(path+'/register',{token,body:{flights,stacks}});
    db.prepare('UPDATE users SET balance=1100*100 WHERE id=?').run(uid);
    assert.equal((await purchase([7,8],5)).status,200);
    assert.equal(balance(),0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=?').get(id).n,10);
    assert.equal(db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=?").get(id).n,-1100);
    db.prepare('UPDATE users SET balance=110*100 WHERE id=?').run(uid);
    assert.equal((await purchase([6,7],1)).status,409,'An already-entered flight rejects the whole batch');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND flight=6').get(id).n,0);
    assert.equal(balance(),110);
    assert.equal((await purchase([4,5],1)).status,400,'Insufficient total funds rejects every flight');
    assert.equal(balance(),110);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND flight IN (4,5)').get(id).n,0);
    assert.equal((await purchase([4,4],1)).status,400,'Duplicate flight IDs cannot duplicate a charge');
    db.prepare('UPDATE users SET balance=1000*100 WHERE id=?').run(uid);
    db.prepare('UPDATE tournaments SET max_players=1 WHERE id=?').run(id);
    const other=await srv.post('/api/auth/register',{body:{login:'batchother',nick:'Batch other',password:'disposable-pass'}});assert.equal(other.status,200);
    db.prepare('UPDATE users SET balance=110*100 WHERE id=?').run(other.data.user.id);
    assert.equal((await srv.post(path+'/register',{token:other.data.token,body:{flight:4,stacks:1}})).status,200);
    assert.equal((await purchase([3,4],1)).status,409,'A full later flight rolls back earlier purchases');
    assert.equal(balance(),1000);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND flight=3').get(id).n,0);
    db.prepare("UPDATE tournaments SET start_at=?,status='running' WHERE id=?").run(new Date(Date.now()-1000).toISOString(),id);
    assert.equal((await purchase([2,1],1)).status,409,'One closed flight rolls back earlier valid rows');
    assert.equal(balance(),1000);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND flight=2').get(id).n,0);
  }finally{db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});}
});

test('sponsored multi-flight purchases fund each flight once and leave seats for guests',async()=>{
  const {registerFlipPlayStacks}=await import('./flip-play-money.js');
  const srv=await startServer(),db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try{
    const id='repeat-sponsored-flight';
    db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,max_players,start_at,status,enabled) VALUES(?,'Bot flights','holdem','play_flip_go',100,0,2,?,'registering',1)").run(id,new Date(Date.now()+3600000).toISOString());
    const bot=(await srv.post('/api/auth/guest',{body:{}})).data.user.id;
    db.prepare('INSERT INTO play_rotation_bots(position,user_id) VALUES(99,?)').run(bot);
    db.prepare('UPDATE users SET balance=0 WHERE id=?').run(bot);
    registerFlipPlayStacks(db,id,bot,1,5,true);
    registerFlipPlayStacks(db,id,bot,2,3,true);
    assert.throws(()=>registerFlipPlayStacks(db,id,bot,2,3,true),/Already registered/);
    const ledger=db.prepare('SELECT kind,COUNT(*) n,SUM(amount) total FROM transactions WHERE tournament_id=? AND user_id=? GROUP BY kind ORDER BY kind').all(id,bot);
    assert.deepEqual(ledger.map(r=>[r.kind,r.n,r.total]),[['bot_entry_grant',2,800],['tourney_buyin',8,-800]]);
    const guest=(await srv.post('/api/auth/guest',{body:{}})).data;
    const r=await srv.post('/api/tournaments/'+id+'/register',{token:guest.token,body:{flight:2,stacks:2}});
    assert.equal(r.status,200);
    assert.equal((await srv.get('/api/me',{token:guest.token})).data.user.balance,guest.user.balance-20000);
  }finally{db.close();await srv.stop();}
});

test('two paid flight wins carry into one Go entry without another wallet posting', async () => {
  const srv = await startServer(), db = new DatabaseSync(srv.dataDir+'/ggpoker.db');
  try {
    const id = 'repeat-qualifier', start = Date.now()+3600000;
    db.exec('PRAGMA busy_timeout=5000');
    db.prepare("INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,max_players,start_at,status,enabled) VALUES(?,'Repeat qualifier','holdem','play_flip_go',100,0,9,?,'registering',1)").run(id,new Date(start).toISOString());
    const players = [];
    for (const purchases of [[[1,4],[2,2]], [[3,1]]]) {
      const guest = await srv.post('/api/auth/guest',{body:{}});
      assert.equal(guest.status,200);
      const {token,user} = guest.data;
      players.push(user.id);
      for (const [flight,stacks] of purchases) {
        const res = await srv.post('/api/tournaments/'+id+'/register',{token,body:{flight,stacks}});
        assert.equal(res.status,200);
      }
    }
    const balances = () => players.map(uid => db.prepare('SELECT balance FROM users WHERE id=?').get(uid).balance);
    const ledger = () => db.prepare('SELECT user_id,amount,currency,kind FROM transactions WHERE tournament_id=? ORDER BY rowid').all(id);
    const before = balances(), receipts = ledger();
    assert.deepEqual(before,[540000,590000]);
    assert.deepEqual(receipts.map(r=>[r.user_id,r.amount,r.currency,r.kind]),
      [...Array(6).fill(players[0]),players[1]].map(uid=>[uid,-100,'PLAY','tourney_buyin']));
    const event = db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
    const engine = createFlipEvents(db,{clock:()=>start+70*60000});
    const fields = [];
    assert.equal(engine.start(event),true);
    for(let i=0;i<2;i++) engine.tick(event,(_,field)=>fields.push(field));
    assert.deepEqual(fields.map(field=>field.sort((a,b)=>a.userId-b.userId)),
      [[{userId:players[0],stack:6000},{userId:players[1],stack:1000}]]);
    assert.deepEqual(balances(),before);
    assert.deepEqual(ledger(),receipts);
  } finally { db.close(); await srv.stop(); fs.rmSync(srv.dataDir,{recursive:true,force:true}); }
});
