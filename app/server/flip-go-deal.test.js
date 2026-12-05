import test from 'node:test';
import assert from 'node:assert/strict';
import {GoDeal} from './flip-go-deal.js';
const players=[{id:1,stack:100},{id:2,stack:300}], ids=[1,2], prizes=[100,40];
function ready(){const d=new GoDeal();ids.forEach(id=>d.interest(id,true,ids));assert.equal(d.beforeHand(players,prizes,0),true);return d;}
test('interest alone pays nothing; unanimous approval settles exactly once',()=>{
 const d=new GoDeal(),paid=[];
 d.interest(1,true,ids);assert.equal(d.beforeHand(players,prizes,0),false);
 d.interest(1,false,ids);d.interest(2,true,ids);assert.equal(d.beforeHand(players,prizes,0),false);
 d.interest(1,true,ids);assert.equal(d.beforeHand(players,prizes,0),true);
 const offer=d.offer.id,vote=id=>d.vote(id,offer,true,players,1,o=>paid.push(o.awards));
 assert.throws(()=>vote(3));assert.equal(vote(1),false);assert.equal(vote(1),false);assert.deepEqual(paid,[]);
 assert.equal(vote(2),true);assert.deepEqual(paid,[[{id:1,amount:55},{id:2,amount:85}]]);
 assert.throws(()=>vote(2));assert.equal(d.beforeHand(players,prizes,10),false);
});
test('rejection, expiration or changed stacks invalidate all approvals',()=>{
 for(const cause of ['reject','timeout','stack']){
  const d=ready(),id=d.offer.id,never=()=>assert.fail('unexpected credit');
  d.vote(1,id,true,players,2,never);
  if(cause==='reject')d.vote(2,id,false,players,3,never);
  else assert.throws(()=>d.vote(2,id,true,cause==='stack'?[{id:1,stack:101},players[1]]:players,cause==='timeout'?60001:3,never));
  assert.equal(d.beforeHand(players,prizes,70000),false);assert.throws(()=>d.vote(1,id,true,players,70001,never));
 }
});
test('failed atomic settlement can be retried with the same offer id',()=>{
 const d=ready(),id=d.offer.id;d.vote(1,id,true,players,1,()=>assert.fail());
 assert.throws(()=>d.vote(2,id,true,players,2,()=>{throw Error('rollback')}));
 assert.equal(d.completed,null);assert.equal(d.vote(2,id,true,players,3,o=>assert.equal(o.id,id)),true);
});
