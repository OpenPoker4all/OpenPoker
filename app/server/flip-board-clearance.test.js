import assert from 'node:assert/strict';
import test from 'node:test';
import {flipRunoutProgress} from '../src/lib/flipRunout.ts';
test('only a timed one-board hold clears after awards and before the next deal',()=>{
 const timing={settledAt:new Date(0).toISOString(),endsAt:new Date(18000).toISOString()};
 const progress=(ms,n=1,t=timing)=>flipRunoutProgress(t,n,ms);
 assert.equal(progress(15749).clear,false);
 assert.equal(progress(15750).clear,true);
 assert.equal(progress(15750).awards,true);
 assert.equal(progress(19000).clear,true);
 assert.equal(progress(17000,2).clear,false);
 assert.equal(progress(17000,1,{}).clear,false);
 assert.equal(progress(5,1,{...timing,endsAt:new Date(100).toISOString()}).clear,false);
});
test('deal follows the saved clock and skips staging on a short decision clock',async()=>{
 const {flipDealtCards}=await import('../src/lib/flipRunout.ts');
 assert.deepEqual([0,850,1050,1250,22000].map(t=>flipDealtCards(t,30000-t,false)),[0,1,2,3,3]);
 assert.equal(flipDealtCards(0,2000,false),3);
 assert.equal(flipDealtCards(0,30000,true),3);
 assert.equal(flipDealtCards(NaN,30000,false),3);
});
