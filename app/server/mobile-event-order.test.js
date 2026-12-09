import test from 'node:test';
import assert from 'node:assert/strict';
import {mobileEventOrder} from '../src/lib/mobileLobby.ts';
test('mobile guests see running and registering events before completed history',()=>{
 const rows=[...Array.from({length:16},(_,i)=>({id:i,status:'completed'})),{id:16,status:'registering'},{id:17,status:'running'},{id:18,status:'running'}];
 assert.deepEqual(mobileEventOrder(rows).map(x=>x.id),[17,18,16,...Array.from({length:16},(_,i)=>i)]);
 assert.equal(rows[0].id,0);
});
