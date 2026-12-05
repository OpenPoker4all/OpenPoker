import test from 'node:test';
import assert from 'node:assert/strict';
import {flipRunoutProgress} from '../src/lib/flipRunout.ts';

test('Flip presentation reveals each board before announcing its awards, including after reload',()=>{
 const start=Date.parse('2026-12-01T01:00:00Z');
 const timing={settledAt:new Date(start).toISOString(),endsAt:new Date(start+18000).toISOString()};
 assert.deepEqual(flipRunoutProgress(timing,2,start),{cards:[0,0],awards:false,clear:false});
 assert.deepEqual(flipRunoutProgress(timing,2,start+2500),{cards:[3,0],awards:false,clear:false});
 assert.deepEqual(flipRunoutProgress(timing,2,start+5500),{cards:[5,0],awards:false,clear:false});
 assert.deepEqual(flipRunoutProgress(timing,2,start+8500),{cards:[5,3],awards:false,clear:false});
 assert.deepEqual(flipRunoutProgress(timing,2,start+12000),{cards:[5,5],awards:true,clear:false});
 assert.deepEqual(flipRunoutProgress(timing,1,start+12000),{cards:[5],awards:true,clear:false});
 assert.deepEqual(flipRunoutProgress(timing,1,start+16000),{cards:[5],awards:true,clear:true});
 assert.deepEqual(flipRunoutProgress(timing,2,start-1000),{cards:[0,0],awards:false,clear:false});
 assert.deepEqual(flipRunoutProgress(timing,2,start+19000),{cards:[5,5],awards:true,clear:false});
});

test('historical Flip hands without timing are immediately readable',()=>{
 assert.deepEqual(flipRunoutProgress({},2,0),{cards:[5,5],awards:true,clear:false});
 assert.deepEqual(flipRunoutProgress({settledAt:'invalid'},1,0),{cards:[5],awards:true,clear:false});
});
