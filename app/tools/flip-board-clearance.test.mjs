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
