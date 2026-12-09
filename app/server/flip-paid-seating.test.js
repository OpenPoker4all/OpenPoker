import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerFlipPlayFlights} from './flip-play-money.js';
import {TournamentRoom} from './tournament-room.js';
import {saveTableHand} from './save-table-hand.js';
import {PokerTable} from './table.js';
import {seatQualifiedGoField} from './flip-go-seating.js';
import {createFlipEvents} from './flip-events.js';

test('paid stacks reach the same players at the Flip table and two flight winners play Go with their earned stacks',async()=>{
  process.env.GGPOKER_DATA=fs.mkdtempSync(path.join(os.tmpdir(),'openplayers-paid-seating-'));
  const {db}=await import('./db.js');
  try {
    const start=Date.now()+3600000, id='paid-seating';
    db.prepare("INSERT INTO tournaments(id,name,game,ruleset,start_at,buyin,fee,starting_stack,max_players,status) VALUES(?,?,'holdem','play_flip_go',?,100,10,1000,18,'registering')").run(id,id,new Date(start).toISOString());
    const players=[1,2,3,4,5].map(n=>Number(db.prepare("INSERT INTO users(login,nick,password,balance) VALUES(?,?,'unused',200000)").run('buyer'+n,'Buyer '+n).lastInsertRowid));
    players.forEach((uid,i)=>registerFlipPlayFlights(db,id,uid,[i<3?1:2],i+1));
    let now=start;
    const ev=createFlipEvents(db,{clock:()=>now,discardMs:1,showdownMs:0});
    const t=db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
    assert.ok(ev.start(t));
    const tables=new Map();
    const room=new TournamentRoom({id,seats:9,tournament:{mode:'STANDARD',prizePool:600},ops:{
      table:key=>tables.get(key),broadcast:()=>{},
      createTable:({tableId,tournament})=>{
        const table=new PokerTable({id:tableId,name:'Go final',tournamentId:id,game:'holdem',sb:50,bb:100,seats:9,min_buyin:1000,max_buyin:1000,tournament},{onEvent:()=>{},onHandSave:h=>saveTableHand(db,h)});
        tables.set(tableId,table);return table;
      }
    }});
    const seated=[]; const go=(_t,field)=>{seatQualifiedGoField(db,room,field);seated.push(field);};
    ev.tick(t,go);
    assert.deepEqual(db.prepare('SELECT user_id,purchased_stack FROM flip_players ORDER BY user_id').all().map(row=>[row.user_id,row.purchased_stack]),players.slice(0,3).map((uid,i)=>[uid,(i+1)*1000]));
    for(let i=0;i<200&&!seated.length;i++){now+=60000;ev.tick(t,go);}
    assert.equal(seated.length,1);
    assert.equal(seated[0].length,2);
    assert.deepEqual(room.payouts(),[{place:1,amount:339},{place:2,amount:261}]);
    assert.deepEqual(room.snapshot({voidLiveHands:true}).goAwards,[339,261]);
    const finalTable=[...tables.values()][0];
    assert.equal(finalTable.handNo,1);
    for(const [i,group] of [players.slice(0,3),players.slice(3)].entries()){
      const qualified=seated[0].find(p=>group.includes(p.userId));
      assert.ok(qualified.stack >= [6000,9000][i]);
      assert.equal(finalTable.handStartStack[qualified.userId],qualified.stack);
    }
    const actor=finalTable.actor;
    assert.equal(finalTable.act(actor,'fold').ok,true);
    const history=db.prepare('SELECT tournament_id,players,result FROM hands WHERE hand_id=?').get(finalTable.handId);
    assert.equal(history.tournament_id,id);
    assert.deepEqual(JSON.parse(history.players).filter(p=>p.inHand).map(p=>p.id).sort(),seated[0].map(p=>p.userId).sort());
    assert.ok(JSON.parse(history.result).winners.some(p=>p.id===seated[0].find(p=>p.userId!==actor).userId));
    assert.ok(db.prepare('SELECT count(*) n FROM hands WHERE tournament_id=?').get(id).n>0);
    assert.deepEqual(players.map(uid=>db.prepare('SELECT balance FROM users WHERE id=?').get(uid).balance),[189000,178000,167000,156000,145000]);
  } finally {db.close();fs.rmSync(process.env.GGPOKER_DATA,{recursive:true,force:true});}
});

test('the only paid qualifier receives the pool once without a fictitious Go hand',()=>{
  const awards=[], tables=new Map();
  const room=new TournamentRoom({id:'sole',seats:8,tournament:{mode:'STANDARD',prizePool:300},ops:{
    table:id=>tables.get(id),broadcast:()=>{},persistWinner:award=>awards.push(award),
    createTable:({tableId,tournament})=>{
      const table=new PokerTable({id:tableId,name:'Sole qualifier',tournamentId:'sole',game:'holdem',sb:50,bb:100,seats:8,min_buyin:1000,max_buyin:1000,tournament},{onEvent:()=>{}});
      tables.set(tableId,table);return table;
    }
  }});
  const identity={prepare:()=>({get:id=>({id,nick:'Qualifier'})})};
  seatQualifiedGoField(identity,room,[{userId:42,stack:3000}]);
  room.checkWinner();
  assert.deepEqual(awards.map(a=>[a.playerId,a.place,a.prize]),[[42,1,300]]);
  assert.equal(room.anyHandDealt(),false);
});
