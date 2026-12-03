import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {registerFlipPlayFlights} from './flip-play-money.js';
import {createFlipEvents} from './flip-events.js';

test('paid stacks reach the same players at the Flip table and a saved hand qualifies a Go entrant',async()=>{
  process.env.GGPOKER_DATA=fs.mkdtempSync(path.join(os.tmpdir(),'openplayers-paid-seating-'));
  const {db}=await import('./db.js');
  try {
    const start=Date.now()+3600000, id='paid-seating';
    db.prepare("INSERT INTO tournaments(id,name,game,ruleset,start_at,buyin,fee,starting_stack,max_players,status) VALUES(?,?,'holdem','play_flip_go',?,100,10,1000,18,'registering')").run(id,id,new Date(start).toISOString());
    const players=[1,2,3].map(n=>Number(db.prepare("INSERT INTO users(login,nick,password,balance) VALUES(?,?,'unused',200000)").run('buyer'+n,'Buyer '+n).lastInsertRowid));
    players.forEach((uid,i)=>registerFlipPlayFlights(db,id,uid,[1],i+1));
    let now=start;
    const ev=createFlipEvents(db,{clock:()=>now,discardMs:1,showdownMs:0});
    const t=db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
    assert.ok(ev.start(t));
    const seated=[]; const go=(_t,field)=>seated.push(field);
    ev.tick(t,go);
    assert.deepEqual(db.prepare('SELECT user_id,purchased_stack FROM flip_players ORDER BY user_id').all().map(row=>[row.user_id,row.purchased_stack]),players.map((uid,i)=>[uid,(i+1)*1000]));
    for(let i=0;i<200&&!seated.length;i++){now+=60000;ev.tick(t,go);}
    assert.equal(seated.length,1);
    assert.equal(seated[0].length,1);
    assert.ok(players.includes(seated[0][0].userId));
    assert.ok(seated[0][0].stack>=6000);
    assert.ok(db.prepare('SELECT count(*) n FROM hands WHERE tournament_id=?').get(id).n>0);
    assert.deepEqual(players.map(uid=>db.prepare('SELECT balance FROM users WHERE id=?').get(uid).balance),[189000,178000,167000]);
  } finally {db.close();fs.rmSync(process.env.GGPOKER_DATA,{recursive:true,force:true});}
});
