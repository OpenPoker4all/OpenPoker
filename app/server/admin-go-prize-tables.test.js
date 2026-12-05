import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from './test-helpers.js';
import {TournamentRoom} from './tournament-room.js';
const spec=()=>({version:1,tables:[{qualifiers:2,pool:1200,bands:[{from:1,to:1,amount:700},{from:2,to:2,amount:500}]}]});

test('SuperAdmin exact Go tables are atomic, versioned and immutable after a paid booking',async()=>{
 const srv=await startServer();const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');db.exec('PRAGMA busy_timeout=5000');
 try{
  const token=await srv.login('admin','admin123');
  const create=(id,go_prize_tables)=>srv.post('/api/admin/tournaments',{token,body:{preset:'play_flip_go',id,go_prize_tables}});
  const endpoint=id=>`/api/admin/tournaments/${id}/go-prize-tables`;
  const invalid=spec();invalid.tables[0].pool=1201;
  assert.equal((await create('invalid-exact',invalid)).status,400);
  assert.equal(db.prepare('SELECT id FROM tournaments WHERE id=?').get('invalid-exact'),undefined,'no orphan tournament');
  assert.equal(db.prepare('SELECT count(*) n FROM flip_go_prize_tables').get().n,0);
  assert.equal((await srv.post('/api/admin/tournaments',{token,body:{id:'wrong-format',go_prize_tables:spec()}})).status,400);
  assert.equal((await create('exact',spec())).status,200);
  assert.equal((await srv.get(endpoint('exact'))).status,401);
  assert.deepEqual((await srv.get(endpoint('exact'),{token})).data,{revision:1,spec:spec(),locked:false});
  const revised=spec();revised.tables[0].bands[0].amount=800;revised.tables[0].bands[1].amount=400;
  assert.equal((await srv.put(endpoint('exact'),{token,body:{go_prize_tables:revised}})).data.revision,2);
  assert.equal((await srv.post('/api/admin/tournaments',{token,body:{id:'exact',buyin:1}})).status,409,'generic editor cannot bypass exact terms');
  const user=await srv.post('/api/auth/register',{body:{login:'exact_prize_guest',nick:'Prize Guest',password:'secret12'}});
  assert.equal(user.status,200);
  assert.equal((await srv.put(endpoint('exact'),{token:user.data.token,body:{go_prize_tables:spec()}})).status,403);
  assert.equal((await srv.post('/api/admin/users/'+user.data.user.id,{token,body:{action:'set',play_chips:500}})).status,200);
  assert.equal((await srv.post('/api/tournaments/exact/register',{token:user.data.token,body:{flight:1,stacks:5}})).status,200);
  assert.equal((await srv.get(endpoint('exact'),{token})).data.locked,true);
  assert.equal((await srv.put(endpoint('exact'),{token,body:{go_prize_tables:spec()}})).status,409);
  assert.equal((await srv.post('/api/admin/tournaments',{token,body:{id:'exact',delete:true}})).status,200,'cancellation remains available');
  assert.equal((await srv.get('/api/me',{token:user.data.token})).data.user.play_chips,500,'all purchased stacks refunded');
  assert.equal((await srv.put(endpoint('exact'),{token,body:{go_prize_tables:null}})).status,409,'refund cannot unlock historical promises');
  assert.equal(db.prepare('SELECT count(*) n FROM flip_go_prize_tables WHERE tournament_id=?').get('exact').n,2);
 }finally{db.close();await srv.stop();}
});

test('locked exact awards and revision survive restart even with a changed descriptor',()=>{
 const room=new TournamentRoom({id:'exact-restore',seats:8,tournament:{prizePool:1200,goQualifiers:2,flipGoFinal:true,goAwards:[700,500],goPrizeTableRevision:2},ops:{}});
 const restored=new TournamentRoom({id:'exact-restore',seats:8,tournament:{prizePool:9999,goAwards:[1,2],goPrizeTableRevision:7},ops:{}});
 assert.equal(restored.restore(room.snapshot()),true);
 assert.deepEqual(restored.payouts(),[{place:1,amount:700},{place:2,amount:500}]);
 assert.equal(restored.tournament.goPrizeTableRevision,2);
});
