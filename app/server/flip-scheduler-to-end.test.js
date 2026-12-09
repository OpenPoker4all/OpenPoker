import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from './test-helpers.js';


test('scheduled paid Flip resumes, seats its qualified guests and pays the final Go hand', { timeout: 85000 }, async () => {
  let srv = await startServer({ env: { GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const sockets=[];
  const db = new DatabaseSync(`${srv.dataDir}/ggpoker.db`);
  try {
    db.exec('PRAGMA busy_timeout=5000');
    const users = [],tokens=new Map(),initialBalances=new Map();
    for (let i = 0; i < 9; i++) {
      const guest = await srv.post('/api/auth/guest', { body: {} });
      assert.equal(guest.status, 200);
      users.push(guest.data.user.id);tokens.set(guest.data.user.id,guest.data.token);
      initialBalances.set(guest.data.user.id,guest.data.user.balance);
    }
    const id = `flip-live-${process.pid}`;
    const future = new Date(Date.now() + 60 * 60_000).toISOString();
    const past = new Date(Date.now() - 70 * 60_000).toISOString();
    const admin=await srv.login('admin','admin123');
    const config={id,preset:'play_flip_go',name:'Live Flip acceptance',buyin:100,fee:10,start_at:future,max_players:12,
      go_prize_tables:{version:1,tables:[{pool:900,qualifiers:2,bands:[{from:1,to:1,amount:550},{from:2,to:2,amount:350}]}]}};
    const denied=await srv.post('/api/admin/tournaments',{token:tokens.get(users[0]),body:config});
    assert.ok([401,403].includes(denied.status));
    const created=await srv.post('/api/admin/tournaments',{token:admin,body:config});
    assert.equal(created.status,200,JSON.stringify(created.data));
    const route='/api/tournaments/'+id;
    const available=await srv.get(route+'/flip-flights',{token:tokens.get(users[0])});
    assert.equal(available.status,200);assert.equal(available.data.flights.length,8);
    const owner={token:tokens.get(users[0])};
    const selected=await srv.post(route+'/register',{...owner,body:{flights:[2,8],stacks:5}});
    assert.equal(selected.status,200,JSON.stringify(selected.data));
    for(const flight of [2,8]){
      const cancel=await srv.post(route+'/unregister',{...owner,body:{flight}});
      assert.equal(cancel.status,200,JSON.stringify(cancel.data));
      assert.equal(cancel.data.amount,550);
    }
    assert.equal((await srv.get('/api/me',owner)).data.user.balance,initialBalances.get(users[0]));
    for(const userId of users){
      const response=await srv.post(route+'/register',{token:tokens.get(userId),body:{flight:1,stacks:1}});
      assert.equal(response.status,200,JSON.stringify(response.data));
    }
    const early=await srv.post(route+'/play',{token:tokens.get(users[0])});
    assert.equal(early.status,409);

    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(past, id);
    let running;
    for (let i = 0; i < 100; i++) {
      running = db.prepare('SELECT status FROM tournaments WHERE id=?').get(id)?.status;
      if (running === 'running') break;
      await sleep(100);
    }
    assert.equal(running, 'running');
    assert.equal(db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(id)?.stage, 'multi');
    let tables = 0;
    for (let i = 0; i < 100; i++) {
      tables = db.prepare('SELECT COUNT(*) n FROM flip_event_tables WHERE event=?').get(id).n;
      if (tables > 0) break;
      await sleep(100);
    }
    assert.equal(tables, 2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_players p JOIN flip_sessions s ON s.id=p.session_id JOIN flip_event_tables t ON t.session=s.id WHERE t.event=?').get(id).n, 9);
    await srv.stop('SIGTERM');
    const resumeEnv={ NODE_OPTIONS:'--require='+JSON.stringify(fileURLToPath(new URL('./fixtures/flip-integration-clock.cjs',import.meta.url))), GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' };
    const crashFixture=fileURLToPath(new URL('./fixtures/flip-go-hard-stop.cjs',import.meta.url));
    srv=await startServer({dataDir:srv.dataDir,env:{...resumeEnv,TEST_CRASH_AT_GO:id,NODE_OPTIONS:resumeEnv.NODE_OPTIONS+' --require='+JSON.stringify(crashFixture)}});
    for(let i=0;i<400 && srv.child.signalCode!=='SIGKILL';i++)await sleep(50);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_event_tables WHERE event=?').get(id).n,2);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_event_state WHERE event=?').get(id).n,1);
    assert.equal(srv.child.signalCode,'SIGKILL','test process crashed immediately after committing Go');
    assert.equal(db.prepare('select stage from flip_event_state where event=?').get(id)?.stage,'go');
    assert.equal(db.prepare('select count(*) n from hands where tournament_id=? and table_id=?').get(id,'tourney-'+id).n,0,'opening Go hand was never settled');
    const qualifiers=db.prepare("select p.user_id from flip_players p join flip_event_tables t on p.session_id=t.session where t.event=? and p.state='qualified'").all(id).map(r=>r.user_id);
    assert.equal(qualifiers.length,2);
    const expected=db.prepare("select p.user_id as id,sum(p.stack) as stack from flip_players p join flip_event_tables t on p.session_id=t.session where t.event=? and p.state='qualified' group by p.user_id order by p.user_id").all(id);
    const saved=JSON.parse(db.prepare('select state from tourney_state where tournament_id=?').get(id)?.state??'null');
    assert.ok(saved,'Go opening stacks persisted before a hard stop');
    assert.deepEqual(saved.flights.flatMap(f=>f.players.map(p=>[p.id,p.stack])).sort((a,b)=>a[0]-b[0]),expected.map(p=>[p.id,p.stack]));
    srv=await startServer({dataDir:srv.dataDir,env:resumeEnv});
    for(const uid of qualifiers){
      const token=tokens.get(uid), play=await srv.post('/api/tournaments/'+id+'/play',{token});
      assert.equal(play.status,200,JSON.stringify(play.data));
      assert.equal(play.data.tableId,"tourney-"+id,JSON.stringify(play.data));
      const socket=srv.socket(token);sockets.push(socket);await socket.opened;
      const acted=new Set();
      socket.ws.on('message',raw=>{
        const m=JSON.parse(raw),s=m.state;
        if(m.type!=='state'||s.actor!==uid)return;
        const key=[s.id,s.handNo,s.turnNo].join(':');if(acted.has(key))return;acted.add(key);
        socket.send({type:'action',action:'allin',tableId:s.id,turnNo:s.turnNo,handNo:s.handNo});
      });
      const joined=socket.next(m=>m.type==='joined'||m.type==='error');
      socket.send({type:'join_table',tableId:play.data.tableId});
      assert.equal((await joined).type,'joined');
    }
    for(let i=0;i<1200;i++){
      if(db.prepare('select status from tournaments where id=?').get(id).status==='completed')break;
      await sleep(50);
    }
    const receipts=db.prepare("select kind,user_id,amount,currency from transactions where tournament_id=? and kind in ('tourney_win','tourney_payout') order by amount desc").all(id);
    assert.deepEqual(receipts.map(r=>[r.amount,r.currency]),[[550,'PLAY'],[350,'PLAY']]);
    assert.equal(db.prepare('select status from tournaments where id=?').get(id).status,'completed');
    const last=db.prepare("select hand_id,result,players from hands where tournament_id=? and table_id=? order by id desc limit 1").get(id,'tourney-'+id);
    assert.ok(last?.hand_id);
    const winners=JSON.parse(last.result).winners.map(w=>w.id);
    assert.deepEqual(winners,[receipts[0].user_id]);
    assert.deepEqual(qualifiers.toSorted(),receipts.map(r=>r.user_id).toSorted());
    const playersInHand=JSON.parse(last.players).filter(p=>p.inHand).map(p=>p.id);
    assert.deepEqual(playersInHand.toSorted(),qualifiers.toSorted());
    for(const uid of users){
      const award=receipts.find(r=>r.user_id===uid)?.amount||0;
      assert.equal(db.prepare('select balance from users where id=?').get(uid).balance,initialBalances.get(uid)+(award-110)*100);
    }
  } finally {
    for(const s of sockets)s.ws.close();
    db.close();
    await srv.stop();
  }
});

test('one later-flight buyer survives opening; a second guest after restart funds the final prize', {timeout:30000}, async()=>{
  const env={GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100',NODE_OPTIONS:'--require='+JSON.stringify(fileURLToPath(new URL('./fixtures/flip-integration-clock.cjs',import.meta.url)))};
  let srv=await startServer({env});
  const db=new DatabaseSync(srv.dataDir+'/ggpoker.db'),id='late-H-'+process.pid;
  db.exec('PRAGMA busy_timeout=5000');
  try {
    const guests=[];
    for(let i=0;i<2;i++)guests.push((await srv.post('/api/auth/guest',{body:{}})).data);
    const created=await srv.post('/api/admin/tournaments',{token:await srv.login('admin','admin123'),body:{id,preset:'play_flip_go',name:'Late H',buyin:100,fee:10,start_at:new Date(Date.now()+3600000).toISOString(),max_players:12}});
    assert.equal(created.status,200,JSON.stringify(created.data));
    const book=(guest,stacks)=>srv.post('/api/tournaments/'+id+'/register',{token:guest.token,body:{flight:8,stacks}});
    assert.equal((await book(guests[0],1)).status,200);
    srv.makeDue(id);
    const status=()=>db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status;
    for(let i=0;i<60&&status()==='registering';i++)await sleep(50);
    assert.equal(status(),'running');
    await srv.stop();srv=await startServer({dataDir:srv.dataDir,env});
    const late=await book(guests[1],2);
    assert.equal(late.status,200,JSON.stringify(late.data));
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now()-70*60000).toISOString(),id);
    // Both guests are offline. Exercise the normal timeout discard on every
    // dealt round rather than assuming a random heads-up flight ends in 12s.
    const expire=db.prepare("UPDATE flip_sessions SET deadline=?,discard_opens_at=? WHERE state='discard' AND id IN (SELECT session FROM flip_event_tables WHERE event=?)");
    for(let i=0;i<400&&status()==='running';i++){
      const past=new Date(Date.now()-1000).toISOString();
      expire.run(past,past,id);
      await sleep(50);
    }
    assert.equal(status(),'completed',JSON.stringify(db.prepare("SELECT t.flight,s.state FROM flip_sessions s JOIN flip_event_tables t ON t.session=s.id WHERE t.event=?").all(id)));
    const awards=db.prepare("SELECT user_id,amount,currency FROM transactions WHERE tournament_id=? AND kind='tourney_win'").all(id);
    const winner=db.prepare("SELECT p.user_id FROM flip_players p JOIN flip_event_tables t ON t.session=p.session_id WHERE t.event=? AND p.state='qualified'").get(id);
    assert.deepEqual(awards.map(r=>[r.user_id,r.amount,r.currency]),[[winner.user_id,300,'PLAY']]);
  } finally {db.close();await srv.stop();}
});
