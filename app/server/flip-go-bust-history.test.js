import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {attachGoBustGroups,saveGoBustGroup} from './flip-go-bust-history.js';
test('same group links both settled tables even when one hand saves after ranking',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec('CREATE TABLE hands(id INTEGER PRIMARY KEY,hand_id TEXT,tournament_id TEXT,table_id TEXT,players TEXT,meta TEXT);CREATE TABLE go_bust_groups(event TEXT,player INTEGER,group_no INTEGER,PRIMARY KEY(event,player))');
  const save=(event,id,pid,tid)=>{
    const players=[{id:pid,stack:0,totalBet:100,win:0}];
    db.prepare("INSERT INTO hands(hand_id,tournament_id,table_id,players,meta) VALUES(?,?,?,?,?)").run(id,event,tid,JSON.stringify(players),'{}');
    attachGoBustGroups(db,event,id,players);
  };
  save('different','other',3,'tourney-B');save('go','first',3,'tourney-A');
  saveGoBustGroup(db,'go',[{id:3},{id:4}],0);save('go','second',4,'tourney-B');
  const groups=db.prepare("SELECT json_extract(meta,'$.goBustGroup') AS g FROM hands ORDER BY id").all().map(p=>p.g);
  assert.deepEqual(groups,[null,0,0]);
 }finally{db.close();}
});
