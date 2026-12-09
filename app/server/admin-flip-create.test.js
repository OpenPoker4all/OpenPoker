import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';

let srv;
before(async () => { srv = await startServer(); });
after(async () => { await srv.stop(); });

test('SuperAdmin creates an on-demand public Play Money Flip & Go preset', async () => {
  const admin = await srv.login('admin', 'admin123');
  const start = new Date(Date.now() + 3600_000).toISOString();
  const created = await srv.post('/api/admin/tournaments', { token: admin, body: { preset: 'play_flip_go', name: 'Admin Flip Test', start_at: start } });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const detail = await srv.get(`/api/tournaments/${created.data.id}`);
  assert.equal(detail.status, 200);
  assert.deepEqual(
    Object.fromEntries(['ruleset', 'play_money', 'mode', 'max_players', 'starting_stack', 'late_reg'].map((key) => [key, detail.data.tournament[key]])),
    { ruleset: 'play_flip_go', play_money: 1, mode: 'STANDARD', max_players: 18, starting_stack: 1000, late_reg: 0 },
  );

  // Public registration uses the normal Play Money Flip entry path (one paid
  // stack per user), rather than an admin-only registration shortcut.
  for (let i = 0; i < 10; i += 1) {
    const account = await srv.post('/api/auth/register', { body: { login: `admin_flip_bot_${i}`, nick: `Admin Flip Bot ${i}`, password: 'secret12' } });
    assert.equal(account.status, 200);
    const grant = await srv.post(`/api/admin/users/${account.data.user.id}`, { token: admin, body: { action: 'set', play_chips: 100 } });
    assert.equal(grant.status, 200, JSON.stringify(grant.data));
    const registration = await srv.post(`/api/tournaments/${created.data.id}/register`, { token: account.data.token, body: { flight: 1, stacks: 1 } });
    assert.equal(registration.status, 200, JSON.stringify(registration.data));
  }
  const populated = await srv.get(`/api/tournaments/${created.data.id}`);
  assert.equal(populated.data.tournament.entrants, 10);
});

test('ordinary users cannot invoke the SuperAdmin Flip & Go preset', async () => {
  const user = await srv.post('/api/auth/register', { body: { login: 'flip_create_user', nick: 'Flip Create User', password: 'secret12' } });
  assert.equal(user.status, 200);
  const result = await srv.post('/api/admin/tournaments', { token: user.data.token, body: { preset: 'play_flip_go', start_at: new Date(Date.now() + 3600_000).toISOString() } });
  assert.equal(result.status, 403);
});

test('SuperAdmin cancellation archives a Flip identity and refunds all five PLAY stacks',async()=>{
 const token=await srv.login('admin','admin123');
 const id='archive-flip-test';
 assert.equal((await srv.post('/api/admin/tournaments',{token,body:{preset:'play_flip_go',id}})).status,200);
 const account=await srv.post('/api/auth/register',{body:{login:'archive_flip_bot',nick:'Archive Bot',password:'secret12'}});
 assert.equal(account.status,200);
 assert.equal((await srv.post('/api/admin/users/'+account.data.user.id,{token,body:{action:'set',play_chips:500}})).status,200);
 assert.equal((await srv.post('/api/tournaments/'+id+'/register',{token:account.data.token,body:{flight:1,stacks:5}})).status,200);
 assert.equal((await srv.post('/api/admin/tournaments',{token,body:{id,delete:true}})).status,200);
 const archived=(await srv.get('/api/admin/tournaments',{token})).data.tournaments.find(t=>t.id===id);
 assert.equal(archived.enabled,0);assert.equal(archived.status,'cancelled');
 assert.equal((await srv.get('/api/me',{token:account.data.token})).data.user.play_chips,500);
 assert.equal((await srv.post('/api/admin/tournaments',{token,body:{id,status:'registering'}})).status,409);
 assert.equal((await srv.post('/api/admin/tournaments',{token,body:{preset:'play_flip_go',id}})).status,409);
});

test('SuperAdmin can size a Flip flight for larger fields, with bounded whole seats',async()=>{
  const token=await srv.login('admin','admin123');
  const create=max_players=>srv.post('/api/admin/tournaments',{token,body:{preset:'play_flip_go',max_players}});
  for(const bad of [0,1,18.5,5001])assert.equal((await create(bad)).status,400);
  for(const capacity of [45,5000]){
    const result=await create(capacity);
    assert.equal(result.status,200);
    const detail=await srv.get('/api/tournaments/'+result.data.id);
    assert.equal(detail.data.tournament.max_players,capacity);
  }
});

test('SuperAdmin chooses whole Play Money prize contribution and fee per stack',async()=>{
 const token=await srv.login('admin','admin123');
 const create=body=>srv.post('/api/admin/tournaments',{token,body:{preset:'play_flip_go',...body}});
 for(const buyin of [0,-1,1.5,'100',1000000001])assert.equal((await create({buyin})).status,400);
 for(const fee of [-1,1.5,'10',1000000001])assert.equal((await create({fee})).status,400);
 const made=await create({id:'custom-flip-terms',buyin:125,fee:15,gtd:0});assert.equal(made.status,200,JSON.stringify(made.data));
 const id=made.data.id;
 const detail=await srv.get('/api/tournaments/'+id);
 assert.equal(detail.data.tournament.buyin,125);assert.equal(detail.data.tournament.fee,15);
 const account=await srv.post('/api/auth/register',{body:{login:'customflipbuyer',nick:'Custom Flip buyer',password:'disposable-pass'}});assert.equal(account.status,200);
 assert.equal((await srv.post('/api/admin/users/'+account.data.user.id,{token,body:{action:'set',play_chips:1000}})).status,200);
 const bought=await srv.post('/api/tournaments/'+id+'/register',{token:account.data.token,body:{flights:[1,2],stacks:3}});
 assert.equal(bought.status,200,JSON.stringify(bought.data));assert.equal(bought.data.balance,160);
 const populated=await srv.get('/api/tournaments/'+id);
 assert.equal(populated.data.prizePool,750,'Six prize contributions exclude all90 in fees');
 assert.equal((await create({id,buyin:1,fee:0})).status,409,'Booked terms cannot be replaced through preset creation');
 assert.equal((await srv.get('/api/tournaments/'+id)).data.tournament.buyin,125);
});

test('completed Flip details retain the locked Go ladder from saved hands',async()=>{
 const admin=await srv.login('admin','admin123');
 const id='saved-flip-go';
 assert.equal((await srv.post('/api/admin/tournaments',{token:admin,body:{preset:'play_flip_go',id,buyin:100,fee:10,gtd:4500}})).status,200);
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  db.prepare("UPDATE tournaments SET status='completed',entrants=16 WHERE id=?").run(id);
  db.prepare(`INSERT INTO hands(hand_no,table_id,table_name,game,players,board,pot,result,meta,tournament_id) VALUES(1,?,'Saved Go','holdem','[]','',0,'{}',?,?)`).run('tourney-'+id+'-1',JSON.stringify({goAwards:[2541,1959],blinds:{sb:400,bb:800,ante:100}}),id);
  const detail=(await srv.get('/api/tournaments/'+id)).data;
  assert.deepEqual(detail.finalBlinds,{sb:400,bb:800,ante:100},'Finished shows the last recorded blinds');
  assert.equal(detail.placesPaid,2,'flight entries cannot replace the two-player Go field');
  assert.equal(detail.bubble,null,'A saved all-paid Go field has no unpaid bubble, including legacy events');
  assert.deepEqual(detail.payouts,[{place:1,amount:2541},{place:2,amount:1959}]);
  const row=(await srv.get('/api/tournaments')).data.tournaments.find(t=>t.id===id);
  assert.equal(row.prizePool,4500,'listing retains the guaranteed pool and excludes fees');
 }finally{db.close();}
});

test('historical Flip without a saved ladder shows the actual PLAY receipts including deals',async()=>{
 const token=await srv.login('admin','admin123'), id='legacy-paid-flip';
 const create=await srv.post('/api/admin/tournaments',{token,body:{preset:'play_flip_go',id,buyin:100,fee:0,gtd:1500}});
 assert.equal(create.status,200);
 const users=await Promise.all([0,1].map(()=>srv.post('/api/auth/guest',{body:{}})));
 const {DatabaseSync}=await import('node:sqlite'), db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
 db.exec('PRAGMA busy_timeout = 5000');
 try{
  db.prepare("UPDATE tournaments SET status='completed',entrants=15 WHERE id=?").run(id);
  const credit=db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,tournament_id) VALUES(?,?,'PLAY',?,10000,?,?)");
  credit.run(users[0].data.user.id,'tourney_win',650,'winner',id);
  credit.run(users[0].data.user.id,'tourney_deal',50,'deal',id);
  credit.run(users[1].data.user.id,'tourney_payout',800,'finished 2nd',id);
  const {payouts,placesPaid,bubble}=(await srv.get('/api/tournaments/'+id)).data;
  assert.deepEqual(payouts,[{place:1,amount:700},{place:2,amount:800}]);
  assert.equal(placesPaid,2);assert.equal(bubble,null);
 }finally{db.close();}
});
