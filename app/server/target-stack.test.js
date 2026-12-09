import test from 'node:test';
import assert from 'node:assert/strict';
import {settleTargetStack} from './target-stack.js';
const field=(...stacks)=>stacks.map((stack,id)=>({id,stack,inHand:true}));
test('excess goes only to surviving participants, including a folded participant; odd chip goes clockwise',()=>{
 const f=field(105,30,10,0,70);f[2].folded=true;f[4].inHand=false;
 const r=settleTargetStack(f,100);
 assert.deepEqual(r.awards,[0]);assert.deepEqual(r.players.map(p=>p.stack),[0,33,12,0,70]);
 assert.equal(r.removed,100);assert.equal(r.unassigned,0);
});
test('simultaneous and cascading qualifications cannot pay the same player twice',()=>{
 const r=settleTargetStack(field(150,110,85,25),100);
 assert.deepEqual(r.awards,[0,1,2]);assert.deepEqual(r.players.map(p=>p.stack),[0,0,0,70]);
});
test('surplus with no eligible recipient stays explicit in the audit',()=>{
 const r=settleTargetStack(field(115,0),100);assert.equal(r.unassigned,15);
 assert.equal(r.removed+r.unassigned,115);
});
