import test from 'node:test';
import assert from 'node:assert/strict';
import {PokerTable} from './table.js';

test('target-stack flights never create unfunded filler stacks beside a paid late entrant',()=>{
  const table=new PokerTable({id:'late-flight',name:'Satellite',game:'holdem',sb:20,bb:40,seats:6,
    min_buyin:1000,max_buyin:1000,tournament:{managed:true,mode:'SATELLITE',targetStack:1800}});
  assert.ok(table.sit({id:7,nick:'Late guest'},0,1000).ok);
  assert.equal(table.fillBots(5),0);
  assert.deepEqual(table.occupiedSeats().map(s=>[s.player.id,s.player.stack]),[[7,1000]]);
});

import {startServer,sleep} from './test-helpers.js';
import fs from 'node:fs';

test('a published play-rotation ID has a detail route without capturing child routes',async()=>{
  const server=await startServer({env:{DANGG_PLAY_ROTATION:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}});
  try{
    let satellite;
    for(let n=0;n<50&&!satellite;n++){
      satellite=(await server.get('/api/tournaments')).data.tournaments.find(t=>t.id.startsWith('play-rotation-')&&t.ruleset==='play_target_satellite');
      if(!satellite)await sleep(100);
    }
    assert.ok(satellite);
    const path='/api/tournaments/'+satellite.id;
    const detail=await server.get(path);
    assert.equal(detail.status,200);
    assert.equal(detail.data.tournament.id,satellite.id);
    assert.equal((await server.get(path+'/unknown')).status,404);
  }finally{await server.stop();fs.rmSync(server.dataDir,{recursive:true,force:true});}
});
