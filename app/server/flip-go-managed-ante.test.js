import test from 'node:test';
import assert from 'node:assert/strict';
import {baseBlinds} from './tournament-lobby.js';
import {PokerTable} from './table.js';
import {tournamentLevelBlinds} from './tournament-blinds.js';

// PLAYGG TM6732959977: normalized dealer/SB/BB/UTG/CO roles.
// Initial dealer selection and the displayed raise-to/raise-by meaning are not inferred.
function nativeTable(){
 const event={id:'native-go',ruleset:'play_flip_go',chip_economy:0,starting_stack:28400,blind_speed:5};
 const descriptor={...baseBlinds(event),managed:true,flipGoLevels:true,goAwards:[790,610],level:6,blindEvery:5};
 const saved=[];
 const table=new PokerTable({id:'native-go',game:'holdem',...tournamentLevelBlinds(descriptor,6),seats:5,min_buyin:1,max_buyin:100000,tournament:descriptor},{onHandSave:h=>saved.push(h)});
 table.holdStart=true;
 [33000,47000,22000,16000,19000].forEach((stack,seat)=>assert.equal(table.sit({id:seat+1,nick:'P'+seat},seat,stack).ok,true));
 table.button=4;table.holdStart=false;table.startHand();
 return {table,saved};
}
test('the production base descriptor gives every Go player the native ante',()=>{
 const {table}=nativeTable();
 assert.equal(table.pot,400,'five dead antes, not one big-blind ante');
 assert.deepEqual(table.seats.map(s=>s.player.totalBet),[80,380,680,80,80]);
 assert.deepEqual(table.seats.map(s=>s.player.stack),[32920,46620,21320,15920,18920]);
 assert.equal(table.pot+table.totalBets(),1300);
 assert.equal(table.seats.reduce((n,s)=>n+s.player.stack+s.player.bet,table.pot),137000);
});
test('the native opening fold settles1600 and the history identifies per-player posting',()=>{
 for(const raiseTo of [2100,2400]){
  const {table,saved}=nativeTable();
  const act=(id,action,amount)=>{assert.equal(table.actor,id);assert.ok(table.act(id,action,amount).ok);};
  act(4,'fold');act(5,'fold');act(1,'fold');act(2,'raise',raiseTo);act(3,'fold');
  assert.equal(table.result.pot,1600,'400 antes plus two matched600-chip contributions');
  assert.deepEqual(table.seats.map(s=>s.player.stack),[32920,47920,21320,15920,18920]);
  assert.equal(saved.length,1);assert.equal(saved[0].meta.anteMode,'per-player');
  assert.equal(saved[0].meta.bbAnte,undefined);
  table.tournament.goAwards[0]=1;
  assert.deepEqual(saved[0].meta.goAwards,[790,610],'history retains the prize ladder at settlement');
 }
});
test('ordinary and organizer chip tournaments retain their big-blind ante policy',()=>{
 assert.equal(baseBlinds({id:'ordinary',ruleset:'',starting_stack:10000}).anteMode,'big-blind');
 assert.equal(baseBlinds({id:'organizer',ruleset:'play_flip_go',chip_economy:1}).anteMode,'big-blind');
});
test('saved big-blind-ante hands identify the actual poster and amount',()=>{
 const descriptor={...baseBlinds({id:'ordinary',starting_stack:10000}),managed:true,level:2};
 const blinds=tournamentLevelBlinds(descriptor,2),saved=[];
 const table=new PokerTable({id:'ordinary',game:'holdem',...blinds,seats:5,min_buyin:1,max_buyin:10000,tournament:descriptor},{onHandSave:h=>saved.push(h)});
 table.holdStart=true;for(let seat=0;seat<5;seat++)table.sit({id:seat+1,nick:'P'+seat},seat,1000);
 table.button=4;table.holdStart=false;table.startHand();
 for(const id of [4,5,1,2]){assert.equal(table.actor,id);assert.ok(table.act(id,'fold').ok);}
 assert.equal(saved[0].meta.anteMode,'big-blind');
 assert.deepEqual(saved[0].meta.bbAnte,{id:3,amount:blinds.ante});
});
