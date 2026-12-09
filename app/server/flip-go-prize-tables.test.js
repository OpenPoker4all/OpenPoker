import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {normalizeGoPrizeTables,createGoPrizeTables} from './flip-go-prize-tables.js';

const spec=()=>({version:1,tables:[{qualifiers:2,pool:1200,bands:[{from:1,to:1,amount:700},{from:2,to:2,amount:500}]}]});
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE tournaments(id TEXT PRIMARY KEY,ruleset TEXT,play_money INTEGER,chip_economy INTEGER,private INTEGER,status TEXT,start_at TEXT,entrants INTEGER);
 CREATE TABLE tourney_regs(tournament_id TEXT);CREATE TABLE flip_play_entries(tournament_id TEXT,status TEXT);
 CREATE TABLE tourney_award_entries(tournament_id TEXT,entry_id TEXT);CREATE TABLE transactions(tournament_id TEXT,kind TEXT);
 CREATE TABLE audit_log(actor TEXT,action TEXT,detail TEXT);`);
 db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?,?)').run('event','play_flip_go',1,0,0,'registering','2099-01-01T00:00:00Z',0);
 return {db,tables:createGoPrizeTables(db)};
}
test('exact bands cover every qualifier and conserve a whole-chip pool without mutating input',()=>{
 const input=spec(),copy=structuredClone(input);assert.deepEqual(normalizeGoPrizeTables(input),input);assert.deepEqual(input,copy);
 const grouped={version:1,tables:[{qualifiers:3,pool:1200,bands:[{from:1,to:1,amount:600},{from:2,to:3,amount:300}]}]};
 assert.deepEqual(normalizeGoPrizeTables(grouped),grouped);
});
test('rejects gaps, overlap, partial places, zero awards, wrong sums, unsafe numbers and ambiguous profiles',()=>{
 const changes=[s=>s.version=2,s=>s.tables=[],s=>s.tables.push(structuredClone(s.tables[0])),s=>s.tables[0].qualifiers=2.5,s=>s.tables[0].pool=1201,s=>s.tables[0].bands[0].amount=0,s=>s.tables[0].bands[0].amount=Number.MAX_SAFE_INTEGER+1,s=>s.tables[0].bands[1].from=1,s=>s.tables[0].bands[1].to=3,s=>s.tables[0].bands.pop(),s=>s.tables[0].bands.reverse(),s=>s.rounding='guess',s=>s.tables[0].bands[0].amount='700'];
 for(const change of changes){const input=spec();change(input);assert.throws(()=>normalizeGoPrizeTables(input));}
});
test('versions future unbooked tables, selects only an exact pool and field, and preserves prior revisions',()=>{
 const {db,tables}=fixture();const first=tables.write({id:'event',spec:spec(),actor:'operator'});assert.equal(first.revision,1);
 assert.deepEqual(tables.select('event',1200,2),{revision:1,payouts:[{place:1,amount:700},{place:2,amount:500}]});
 assert.equal(tables.select('event',1201,2),null);assert.equal(tables.select('event',1200,3),null);
 assert.equal(tables.write({id:'event',spec:spec(),actor:'operator'}).revision,1,'idempotent save');
 const next=spec();next.tables[0].bands[0].amount=800;next.tables[0].bands[1].amount=400;
 assert.equal(tables.write({id:'event',spec:next,actor:'operator'}).revision,2);
 assert.equal(JSON.parse(db.prepare('SELECT spec FROM flip_go_prize_tables WHERE revision=1').get().spec).tables[0].bands[0].amount,700);
 assert.equal(db.prepare('SELECT count(*) n FROM audit_log').get().n,2);
 assert.equal(tables.write({id:'event',spec:null,actor:'operator'}).revision,3);assert.equal(tables.select('event',1200,2),null);assert.equal(tables.has('event'),false);assert.equal(tables.hasHistory('event'),true);db.close();
});
test('locks edits at first booking even after refunds or registration removal',()=>{
 for(const setup of [
  db=>db.exec("INSERT INTO tourney_regs VALUES('event')"),
  db=>db.exec("INSERT INTO flip_play_entries VALUES('event','refunded')"),
  db=>db.exec("INSERT INTO tourney_award_entries VALUES('event','paid-entry')"),
  db=>db.exec("INSERT INTO transactions VALUES('event','tourney_buyin')"),
  db=>db.exec("UPDATE tournaments SET entrants=1 WHERE id='event'"),
  db=>db.exec("UPDATE tournaments SET status='running' WHERE id='event'"),
  db=>db.exec("UPDATE tournaments SET start_at='2000-01-01' WHERE id='event'")
 ]){const {db,tables}=fixture();tables.write({id:'event',spec:spec(),actor:'operator'});setup(db);assert.equal(tables.read('event').locked,true);assert.throws(()=>tables.write({id:'event',spec:null,actor:'operator'}),e=>e.status===409);assert.equal(tables.read('event').revision,1);db.close();}
});
test('only public Play Money Flip events accept these tables, with no partial revision on rejection',()=>{
 for(const sql of ["UPDATE tournaments SET ruleset=''","UPDATE tournaments SET play_money=0","UPDATE tournaments SET chip_economy=1","UPDATE tournaments SET private=1"]){
  const {db,tables}=fixture();db.exec(sql);assert.throws(()=>tables.write({id:'event',spec:spec(),actor:'operator'}));assert.equal(db.prepare('SELECT count(*) n FROM flip_go_prize_tables').get().n,0);db.close();
 }
});
test('caller-owned transaction rolls back event configuration and its audit together',()=>{
 const {db,tables}=fixture();db.exec('BEGIN IMMEDIATE');tables.write({id:'event',spec:spec(),actor:'operator',transactionOwned:true});db.exec('ROLLBACK');
 assert.equal(tables.read('event').revision,0);assert.equal(db.prepare('SELECT count(*) n FROM audit_log').get().n,0);db.close();
});
