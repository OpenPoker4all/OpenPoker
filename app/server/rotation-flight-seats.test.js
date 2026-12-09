import test from 'node:test';
import assert from 'node:assert/strict';
import {scheduledFlipFlight} from './play-rotation.js';
import {FLIP_OFFSETS} from './flip-flight-clock.js';
test('twelve scheduled bots create contestable flights at all six five-minute offsets across overlapping events',()=>{
 const rows=[];
 for(let i=0;i<12;i++){
  const flight=scheduledFlipFlight(rows),r=rows.find(r=>r.flight===flight);
  if(r)r.n++;else rows.push({flight,n:1});
 }
 assert.ok(rows.every(r=>r.n===2));
 assert.deepEqual(rows.map(r=>FLIP_OFFSETS[r.flight-1]%30).sort((a,b)=>a-b),[0,5,10,15,20,25]);
});
test('a guest alone in a booked flight gets an opponent before filling additional flights',()=>{
 assert.equal(scheduledFlipFlight([{flight:4,n:1},{flight:1,n:2}]),4);
});
test('later guest bookings do not consume the opening pair of bots',()=>{
 const rows=[2,3,4,5,6,7,8].map(flight=>({flight,n:1}));
 assert.equal(scheduledFlipFlight(rows),1);
 rows.push({flight:1,n:1});
 assert.equal(scheduledFlipFlight(rows),1);
});
