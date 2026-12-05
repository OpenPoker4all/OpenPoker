import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from './test-helpers.js';

test('a fresh guest can buy Flip stacks using the free practice funds provided at sign-in', async () => {
  const srv = await startServer();
  const db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const event = 'guest-flip-entry';
    db.prepare(`INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,max_players,start_at,status,enabled)
      VALUES(?, 'Guest Flip', 'holdem', 'play_flip_go', 100, 10, 9, ?, 'registering', 1)`)
      .run(event, new Date(Date.now() + 3600000).toISOString());
    const guest = await srv.post('/api/auth/guest', {body: {}});
    assert.equal(guest.status, 200);
    const {token, user} = guest.data;
    assert.ok(user.balance > 0, 'ordinary guest receives free practice funds');
    const entry = await srv.post(`/api/tournaments/${event}/register`, {token, body: {flight: 1, stacks: 5}});
    assert.equal(entry.status, 200, JSON.stringify(entry.data));
    const entered = (await srv.get('/api/me', {token})).data.user;
    assert.equal(entered.balance, user.balance - 55000, 'header wallet pays five 110-chip stacks');
    assert.equal(entered.play_chips, entered.balance / 100, 'tournament balance is the same wallet in whole-chip units');
    const receipts = db.prepare(`SELECT amount FROM transactions WHERE tournament_id=? AND user_id=? AND kind='tourney_buyin' ORDER BY id`).all(event, user.id);
    assert.equal(receipts.length, 5, 'each purchased stack has a saved buy-in');
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND status=\'paid\'').get(event, user.id).n, 5);
    assert.equal((await srv.post(`/api/tournaments/${event}/unregister`, {token})).status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND status=\'paid\'').get(event, user.id).n, 0);
    const ledger = db.prepare(`SELECT amount FROM transactions WHERE tournament_id=? AND user_id=? AND kind IN ('tourney_buyin','tourney_refund')`).all(event, user.id);
    assert.equal(ledger.reduce((sum, row) => sum + row.amount, 0), 0, 'unregistration refunds the full entry');
    assert.equal((await srv.get('/api/me', {token})).data.user.balance, user.balance);
  } finally {
    db.close();
    await srv.stop();
  }
});

test('a guest can enter an open later flight and reload the same wallet without an admin grant', async () => {
  const srv = await startServer();
  const db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const event='guest-late-flip';
    db.prepare(`INSERT INTO tournaments(id,name,game,ruleset,buyin,fee,max_players,start_at,status,enabled)
      VALUES(?, 'Guest late Flip', 'holdem', 'play_flip_go', 100, 10, 18, ?, 'running', 1)`)
      .run(event,new Date(Date.now()-60000).toISOString());
    const guest=await srv.post('/api/auth/guest',{body:{}});
    assert.equal(guest.status,200);
    const {token,user}=guest.data;
    const flights=(await srv.get(`/api/tournaments/${event}/flip-flights`,{token})).data.flights;
    assert.equal(flights[0].open,false);
    assert.equal(flights[1].open,true,'later flight remains available after the event starts');
    const buy=()=>srv.post(`/api/tournaments/${event}/register`,{token,body:{flight:2,stacks:5}});
    assert.equal((await buy()).status,200,'normal welcome funds cover late-flight entry');
    assert.equal((await srv.get('/api/me',{token})).data.user.balance,user.balance-55000);
    assert.equal((await buy()).status,409,'retry cannot debit or enter twice');
    assert.equal((await srv.get('/api/me',{token})).data.user.balance,user.balance-55000);

    const other=await srv.post('/api/auth/guest',{body:{}});
    // Exhaust only the disposable account, then use the normal public Cashier.
    db.prepare('UPDATE users SET balance=1 WHERE id=?').run(other.data.user.id);
    const enter=()=>srv.post(`/api/tournaments/${event}/register`,{token:other.data.token,body:{flight:2,stacks:1}});
    assert.equal((await enter()).status,400);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM flip_play_entries WHERE user_id=?').get(other.data.user.id).n,0,'unpaid entrant never receives a stack');
    assert.equal((await srv.post('/api/cashier/deposit',{token:other.data.token,body:{amount:11000},headers:{'idempotency-key':'guest-late-reload'}})).status,200);
    assert.equal((await enter()).status,200,'free public reload is spendable in the tournament');
    assert.equal((await srv.get('/api/me',{token:other.data.token})).data.user.balance,1,'fractional Play Money is preserved');
  } finally { db.close();await srv.stop(); }
});

test('two paid late guests are seated and recorded in the first hand of flight B', async () => {
  const srv = await startServer({env:{GGPOKER_TOURNEY_SCHEDULER_MS:'200'}});
  const db = new DatabaseSync(srv.dataDir+'/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
  const id = 'late-guest-hand', api = '/api/tournaments/'+id;
  const moveStart = minutesAgo => db.prepare('UPDATE tournaments SET start_at=? WHERE id=?')
    .run(new Date(Date.now()-minutesAgo*60000).toISOString(),id);
  const poll = () => new Promise(resolve => setTimeout(resolve,100));
  try {
    const admin = await srv.login('admin','admin123');
    const created = await srv.post('/api/admin/tournaments',{token:admin,body:{
      id,name:'Late guest hand',preset:'play_flip_go',buyin:100,fee:0,start_at:new Date(Date.now()+3600000).toISOString()
    }});
    assert.equal(created.status,200);
    // Fund the opening flight so the scheduler starts a populated event.
    for(let i=0;i<2;i++){
      const {token}=(await srv.post('/api/auth/guest',{body:{}})).data;
      assert.equal((await srv.post(api+'/register',{token,body:{flight:1,stacks:1}})).status,200);
    }
    moveStart(1);
    const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status;
    for(const until=Date.now()+15000;status()!=='running' && Date.now()<until;) await poll();
    assert.equal(status(),'running');
    const guests=[];
    for(let i=0;i<2;i++){
      const {token,user}=(await srv.post('/api/auth/guest',{body:{}})).data;
      const {flights}=(await srv.get(api+'/flip-flights',{token})).data;
      assert.equal(flights[0].open,false);
      assert.equal(flights[1].open,true);
      assert.equal((await srv.post(api+'/register',{token,body:{flight:2,stacks:1}})).status,200);
      guests.push({id:user.id,token});
    }
    moveStart(11);
    const seats=new Map();
    const firstHand=db.prepare(`SELECT h.players FROM hands h JOIN flip_event_tables f
      ON h.table_id='flip:'||f.session WHERE f.event=? AND h.tournament_id=f.event AND f.flight=2 AND h.hand_no=1`);
    let hand;
    for(const until=Date.now()+30000;Date.now()<until;){
      for(const guest of guests){
        const {data:v}=await srv.get(api+'/flip-stage',{token:guest.token});
        if(v.stage!=='discard'||v.submitted)continue;
        assert.ok(Number.isInteger(v.seat));
        const discard=await srv.post(api+'/flip-stage',{token:guest.token,body:{sessionId:v.sessionId,round:v.round,index:2}});
        assert.equal(discard.status,200);
        seats.set(guest.id,v.seat);
      }
      hand=firstHand.get(id);
      if(hand)break;
      await poll();
    }
    assert.ok(hand,'Flight B must save hand one');
    assert.equal(new Set(seats.values()).size,2);
    assert.deepEqual(JSON.parse(hand.players).filter(p=>p.inHand).map(p=>p.id).sort(),guests.map(g=>g.id).sort());
    for(const {id:player} of guests){
      const debits=db.prepare("SELECT amount,currency FROM transactions WHERE tournament_id=? AND user_id=? AND kind='tourney_buyin'").all(id,player);
      assert.deepEqual(debits.map(r=>[r.amount,r.currency]),[[-100,'PLAY']]);
    }
  } finally { db.close();await srv.stop(); }
});
