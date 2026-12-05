import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {TournamentRoom} from './tournament-room.js';
import {flipGoPrizes} from './flip-go-prizes.js';

const native=JSON.parse(fs.readFileSync(new URL('./fixtures/native-flip-go-44-5720.json',import.meta.url)));

test('locked native 44-player 57.20 pool preserves every posted prize, including tenth and eleventh',()=>{
 assert.equal(native.awards.length,44);
 assert.equal(native.awards.reduce((sum,n)=>sum+n,0),5720);
 const expected=native.awards.map((amount,i)=>({place:i+1,amount}));
 assert.deepEqual(flipGoPrizes(native.pool,native.qualifiers),expected);
 const room=new TournamentRoom({id:'native-44-5720',seats:8,tournament:{flipGoFinal:true,goQualifiers:44,prizePool:5720},ops:{}});
 assert.deepEqual(room.payouts(),expected);
 // The event controller explicitly locks computed Go awards at seating.
 room.tournament.goAwards=room.payouts().map(p=>p.amount);
 const restored=new TournamentRoom({id:room.id,seats:8,tournament:{prizePool:6000},ops:{}});
 assert.equal(restored.restore(room.snapshot()),true);
 assert.deepEqual(restored.payouts(),expected,'saved promised awards survive a changed descriptor pool');
});
