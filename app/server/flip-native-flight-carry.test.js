import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {createFlipEvents} from './flip-events.js';

const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/native-flip-flight-outcomes-20261202.json',import.meta.url)));

function makeDb(){
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE tournaments(id TEXT PRIMARY KEY,name TEXT,start_at TEXT,starting_stack INTEGER,ruleset TEXT,chip_economy INTEGER,status TEXT);
 CREATE TABLE users(id INTEGER PRIMARY KEY,nick TEXT); CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER);
 CREATE TABLE flip_play_entries(id TEXT PRIMARY KEY,tournament_id TEXT,user_id INTEGER,flight INTEGER,stack_no INTEGER,amount INTEGER,status TEXT);
 CREATE TABLE hands(hand_id TEXT PRIMARY KEY,tournament_id TEXT,hand_no INTEGER,table_id TEXT,table_name TEXT,game TEXT,players TEXT,board TEXT,pot INTEGER,result TEXT,actions TEXT,meta TEXT);`);
 return db;
}

function seed(){
 const db=makeDb(),start=Date.UTC(2026,11,2,7,5),t={id:'native-carry',name:'Native carry fixture',start_at:new Date(start).toISOString(),starting_stack:1000};
 db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?)').run(t.id,t.name,t.start_at,1000,'play_flip_go',0,'registering');
 const users=new Set(fixture.expectedCombinedField.map(([id])=>id));
 for(const [index,id] of [...users].entries()){
  const userId=index+1;
  db.prepare('INSERT INTO users VALUES(?,?)').run(userId,id);
  db.prepare('INSERT INTO tourney_regs VALUES(?,?)').run(t.id,userId);
 }
 fixture.flights.forEach((flight,flightIndex)=>flight.qualifiers.forEach(([id],stackIndex)=>{
  const userId=[...users].indexOf(id)+1;
  db.prepare('INSERT INTO flip_play_entries VALUES(?,?,?,?,?,?,?)').run(`${flight.flight}-${stackIndex}`,t.id,userId,flightIndex+1,stackIndex+1,100,'paid');
 }));
 const now=start+60*60_000;
 const events=createFlipEvents(db,{clock:()=>now,discardMs:1,showdownMs:0,initialButton:0});
 assert.equal(events.start(t),true);
 fixture.flights.forEach((flight,flightIndex)=>{
  const session=`native-carry-${flight.flight}`;
  db.prepare('INSERT INTO flip_event_tables VALUES(?,?,?,?)').run(t.id,flightIndex+1,1,session);
  db.prepare('INSERT INTO flip_sessions VALUES(?,?,?,?,?,?,?,?)').run(session,'finalized',new Date(now).toISOString(),new Date(now).toISOString(),new Date(now).toISOString(),'[]',null,null);
  flight.qualifiers.forEach(([id,stack],seat)=>{
   const userId=[...users].indexOf(id)+1;
   db.prepare('INSERT INTO flip_players(session_id,user_id,seat,hand,discarded,stack,state,purchased_stack) VALUES(?,?,?,?,?,?,?,?)').run(session,userId,seat,'[]',null,stack,'qualified',1000);
  });
 });
 return {db,t,now};
}

function run(expected=fixture.expectedCombinedField){
 const {db,t,now}=seed(),events=createFlipEvents(db,{clock:()=>now,discardMs:1,showdownMs:0,initialButton:0}),go=[];
 const entriesBefore=db.prepare('SELECT * FROM flip_play_entries ORDER BY id').all().map(row=>({...row}));
 events.tick(t,(_event,field)=>go.push(field.map(({userId,stack})=>[fixture.expectedCombinedField[userId-1][0],stack])));
 assert.deepEqual(go,[expected]);
 assert.equal(db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(t.id).stage,'go');
 const reloaded=createFlipEvents(db,{clock:()=>now,discardMs:1,showdownMs:0,initialButton:0});
 reloaded.tick(t,()=>assert.fail('reloaded controller must not seat Go twice'));
 assert.deepEqual(db.prepare('SELECT * FROM flip_play_entries ORDER BY id').all().map(row=>({...row})),entriesBefore);
 assert.equal(db.prepare('SELECT count(*) n FROM hands').get().n,0,'fixture intentionally contains no hand replay');
 db.close();
}

test('native A-H finalized flights carry 45 occurrences into one 44-player Go field exactly once',()=>{
 assert.equal(fixture.qualifyingOccurrences,45);
 assert.equal(fixture.flights.reduce((n,f)=>n+f.qualifiers.length,0),45);
 assert.equal(fixture.expectedCombinedField.length,44);
 assert.equal(fixture.expectedCombinedField.reduce((n,[,stack])=>n+stack,0),1805000);
 assert.equal(fixture.purchasedStackUnits*1000+fixture.derivedBonusChips,1805000);
 for(const flight of fixture.flights)assert.match(flight.sourceSHA256,/^[0-9a-f]{64}$/);
 run();
});

test('native A-H carry regression rejects a redirected or dropped qualifier stack',()=>{
 const expected=fixture.expectedCombinedField.map(row=>[...row]);
 expected[0][1]++;
 assert.throws(()=>run(expected));
});
