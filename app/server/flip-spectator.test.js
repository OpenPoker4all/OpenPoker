import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {flipSpectator,flipLobbyTables} from './flip-spectator.js';
test('Flip spectators select only event tables and never receive predealt boards',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE flip_event_state(event,stage);CREATE TABLE flip_event_tables(event,flight,table_no,session);CREATE TABLE flip_event_flights(event,flight,session);CREATE TABLE flip_sessions(id,state,deadline,boards,hand_metadata,discard_opens_at,updated_at);CREATE TABLE flip_players(session_id,user_id,seat,stack,state,hand,purchased_stack);CREATE TABLE users(id,nick);CREATE TABLE flip_rounds(session_id,round_no,results);
 INSERT INTO flip_event_state VALUES('e','multi');INSERT INTO flip_event_tables VALUES('e',1,1,'s');INSERT INTO flip_sessions VALUES('s','discard','deadline','secret future boards',NULL,NULL,NULL);INSERT INTO users VALUES(1,'Bot One');INSERT INTO flip_players VALUES('s',1,0,1000,'active','[{"r":"A","s":"s","v":14},{"r":"K","s":"s","v":13},{"r":"2","s":"s","v":2}]',1000);`);
 assert.deepEqual(flipLobbyTables(db,'e'),[{id:'flip:s',flipSession:'s',index:1,flight:1,players:1,seats:8,largest:3000,smallest:3000}]);
 const v=flipSpectator(db,'e');assert.equal(v.table.players[0].cards.length,3);assert.equal(v.table.players[0].bonus,2000);assert.equal(v.table.players[0].stack,3000);assert.equal(v.table.showdown,null);assert.ok(!JSON.stringify(v).includes('secret'));assert.equal(flipSpectator(db,'e','foreign').table,null);
 db.prepare('INSERT INTO flip_rounds VALUES(?,?,?)').run('s',1,JSON.stringify({posting:{button:0,level:1,players:[{userId:1,behind:9000}]},seats:[{id:1,hole:[{r:'A',s:'s'},{r:'K',s:'s'}]}],pot:2000,boards:[[{r:'A',s:'h'}]],gains:[{board:0,id:1,amount:2000}],returns:[]}));
 assert.deepEqual(flipSpectator(db,'e').table.showdown.boards,[{cards:['Ah'],awards:[{id:1,amount:2000}]}]);
 assert.deepEqual(flipSpectator(db,'e').table.showdown.hands,[{id:1,cards:['As','Ks']}]);
 db.prepare('UPDATE flip_sessions SET discard_opens_at=?,updated_at=?').run(new Date(Date.now()+18000).toISOString(),new Date().toISOString());
 const held=flipSpectator(db,'e').table;assert.equal(held.state,'showdown');assert.ok(held.players.every(p=>!p.cards.length));assert.equal(held.posting,undefined);assert.ok(Date.parse(held.showdown.settledAt)<Date.parse(held.showdown.endsAt));
 // The session has already prepared the next deal; its button must not replace the current one.
 db.prepare('UPDATE flip_sessions SET hand_metadata=?').run(JSON.stringify({button:7}));
 assert.deepEqual(flipSpectator(db,'e').table.showdown.posting,{button:0});
 assert.equal(flipSpectator(db,'e').table.posting,undefined);
 db.exec("UPDATE flip_sessions SET state='finalized'; UPDATE flip_players SET state='qualified'");
 assert.equal(flipSpectator(db,'e').table?.state,'showdown');
 assert.deepEqual(flipLobbyTables(db,'e').map(t=>t.flipSession),['s']);
 db.prepare('UPDATE flip_sessions SET discard_opens_at=?').run(new Date(Date.now()-1000).toISOString());
 assert.equal(flipSpectator(db,'e').table,null);assert.deepEqual(flipLobbyTables(db,'e'),[]);
 db.exec("UPDATE flip_sessions SET state='finalized',discard_opens_at=NULL; UPDATE flip_players SET state='qualified'");
 assert.deepEqual(flipLobbyTables(db,'e'),[]);
 assert.equal(flipSpectator(db,'e').table,null);
 assert.ok(flipSpectator(db,'e','s').table.showdown);
 db.exec("UPDATE flip_event_state SET stage='go'");assert.equal(flipSpectator(db,'e'),null);db.close();
});

test('large Flip lobby summaries use a bounded number of queries',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE flip_event_state(event,stage);CREATE TABLE flip_event_tables(event,flight,table_no,session);CREATE TABLE flip_event_flights(event,flight,session);CREATE TABLE flip_sessions(id,state,deadline,boards,hand_metadata,discard_opens_at,updated_at);CREATE TABLE flip_players(session_id,user_id,seat,stack,state,hand,purchased_stack);CREATE TABLE users(id,nick);CREATE TABLE flip_rounds(session_id,round_no,results);INSERT INTO flip_event_state VALUES('large','multi');`);
 for(let i=0;i<125;i++){
  db.prepare('INSERT INTO flip_event_tables VALUES(?,?,?,?)').run('large',1,i+1,'s'+i);
  db.prepare('INSERT INTO flip_sessions(id,state,deadline,boards) VALUES(?,?,?,?)').run('s'+i,i===0?'finalized':'discard','','[]');
  db.prepare('INSERT INTO users VALUES(?,?)').run(i,'Bot '+i);
  db.prepare('INSERT INTO flip_players VALUES(?,?,?,?,?,?,?)').run('s'+i,i,0,1000+i,i===0?'qualified':'active','[]',1000);
 }
 let queries=0;const counted={prepare(sql){queries++;return db.prepare(sql);}};
 const tables=flipLobbyTables(counted,'large');assert.equal(tables.length,124);assert.equal(tables[123].largest,1124);assert.equal(tables[123].players,1);assert.equal(tables[123].flipSession,'s124');assert.ok(queries<=3,`expected bounded queries, got ${queries}`);db.close();
});
