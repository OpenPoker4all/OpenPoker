// Offline parity gate: compares the actual room calculator to an observed Go lobby.
// This is a pre-start prize preview, not a final hand history or proof about other fields.
import assert from 'node:assert/strict';
import {TournamentRoom} from '../../app/server/tournament-room.js';
const previews=[
  {at:'02:38',buyin:'0.05',pool:6000,amounts:[1145,913,733,589,473,380,305,245,197,158,142,128,128,116,116,116,116]},
  {at:'02:44',buyin:'3.00',pool:50000,amounts:[28231,21769]},
];
const comparisons=previews.map(({at,buyin,pool,amounts})=>{
  assert.equal(amounts.reduce((a,b)=>a+b,0),pool);
  const tournament={flipGoFinal:true,goQualifiers:amounts.length,prizePool:pool};
  const actual=new TournamentRoom({id:'reference-replay',seats:8,tournament,ops:{}}).payouts();
  assert.equal(actual.length,amounts.length);
  const mismatches=amounts.flatMap((reference,i)=>actual[i].amount===reference?[]:[{place:i+1,reference,danGG:actual[i].amount}]);
  return {observed:'PLAYGG RO 2026-11-30 '+at+' Go lobby for 03:05',buyin,pool,qualifiers:amounts.length,mismatches};
});
console.log(JSON.stringify(comparisons,null,2));
if(comparisons.some(c=>c.mismatches.length))process.exitCode=1;
