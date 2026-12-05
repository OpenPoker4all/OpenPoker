import test from 'node:test';
import assert from 'node:assert/strict';
import {TournamentRoom} from './tournament-room.js';
import {skippedFlipPrizes} from './flip-go-prizes.js';

test('nine entrants who skip Flip use the locked three-place 50/30/20 contract',()=>{
 const descriptor={prizePool:1300,entrants:9,goQualifiers:9,flipGoFinal:false};
 const room=new TournamentRoom({id:'skip-nine',seats:9,tournament:descriptor,ops:{}});
 assert.deepEqual(room.payouts().map(p=>p.amount),[650,390,260]);
 const snapshot=room.snapshot();
 const restored=new TournamentRoom({id:'skip-nine',seats:9,tournament:{prizePool:1300},ops:{}});
 assert.equal(restored.restore(snapshot),true);
 assert.deepEqual(restored.payouts().map(p=>p.amount),[650,390,260]);
});

test('ordinary nine-player poker retains the public harmonic payout',()=>{
 const room=new TournamentRoom({id:'ordinary-nine',seats:9,tournament:{prizePool:1300,entrants:9},ops:{}});
 assert.deepEqual(room.payouts().map(p=>p.amount),[710,354,236]);
});

test('skipped Flip locks its promised awards through a snapshot and honours an accepted regular deal',()=>{
 const room=new TournamentRoom({id:'skip-locked',seats:9,tournament:{prizePool:1300,entrants:9,goQualifiers:9,flipGoFinal:false,goAwards:[650,390,260]},ops:{}});
 const restored=new TournamentRoom({id:'skip-locked',seats:9,tournament:{prizePool:2000},ops:{}});
 assert.equal(restored.restore(room.snapshot()),true);
 assert.deepEqual(restored.payouts().map(p=>p.amount),[650,390,260]);
 restored.deal={status:'made',reserve:100,deferredPlaces:[{place:2,amount:250}]};
 assert.deepEqual(restored.payouts(),[{place:1,amount:100},{place:2,amount:250}]);
});

test('a nine-qualifier Go final still pays all nine qualifiers',()=>{
 const room=new TournamentRoom({id:'go-nine',seats:9,tournament:{prizePool:1300,goQualifiers:9,flipGoFinal:true},ops:{}});
 assert.equal(room.payouts().length,9);
 assert.equal(room.payouts().reduce((sum,p)=>sum+p.amount,0),1300);
});

test('skipped Flip rounding is conserved and safe at the integer boundary',()=>{
 assert.deepEqual(skippedFlipPrizes(7).map(p=>p.amount),[4,2,1]);
 const awards=skippedFlipPrizes(Number.MAX_SAFE_INTEGER);
 assert.ok(awards.every(p=>Number.isSafeInteger(p.amount)));
 assert.equal(awards.reduce((sum,p)=>sum+p.amount,0),Number.MAX_SAFE_INTEGER);
 for(const bad of [-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>skippedFlipPrizes(bad),/safe integer/);
});
test('closed Go standings pay every one of the thirteen posted prizes',()=>{
  const payouts=pool=>new TournamentRoom({id:'closed-go',seats:8,tournament:{flipGoFinal:true,goQualifiers:13,prizePool:pool},ops:{}}).payouts().map(r=>r.amount);
  assert.deepEqual(payouts(101460),[20087,16309,13246,10759,8738,7097,5764,4682,3802,3088,2802,2543,2543]);
  assert.equal(payouts(1300).reduce((a,b)=>a+b),1300);
});
test('the completed 02:05 Go distributes its 750 dollar guarantee over all ten places',()=>{
  const room=new TournamentRoom({id:'closed-ten',seats:8,tournament:{flipGoFinal:true,goQualifiers:10,prizePool:75000},ops:{}});
  assert.deepEqual(room.payouts().map(r=>r.amount),[16253,13154,10648,8620,6978,5649,4573,3702,2997,2426]);
});
test('the completed seven-qualifier $20 Go matches every settled award',()=>{
  const room=new TournamentRoom({id:'closed-seven',seats:8,tournament:{flipGoFinal:true,goQualifiers:7,prizePool:315400},ops:{}});
  assert.deepEqual(room.payouts().map(r=>r.amount),[84794,65901,51219,39809,30940,24047,18690]);
});
test('the locked five-player Go field pays the posted 1,862 dollar pool',()=>{
  const room=new TournamentRoom({id:'locked-five',seats:8,tournament:{flipGoFinal:true,goQualifiers:5,prizePool:186200},ops:{}});
  assert.deepEqual(room.payouts().map(r=>r.amount),[58597,45182,34840,26865,20716]);
});
test('restoring a Go event preserves its promised awards across payout-rule changes',()=>{
  const room=new TournamentRoom({id:'restore-go',seats:8,tournament:{prizePool:4500},ops:{}});
  const older={version:1,goQualifiers:9,flipGoFinal:true,flights:[]};
  room.restore(older);
  assert.deepEqual(room.payouts().map(p=>p.amount),[900,800,700,600,500,400,300,200,100]);
  const promised=[1000,900,700,500,400,350,300,200,150];
  room.restore({...older,goAwards:promised});
  assert.deepEqual(room.payouts().map(p=>p.amount),promised);
  assert.deepEqual(room.snapshot().goAwards,promised);
});
test('large Go fields pay the posted rank bands and conserve the pool',()=>{
  for(const [count,pool,bands] of [
    [24,36528,[[1,6625],[2,5240],[3,4149],[4,3285],[5,2601],[6,2059],[7,1630],[8,1291],[9,1022],[10,809],[11,719],[13,640],[17,569],[24,506]]],
    [44,6538,[[1,1103],[2,844],[3,653],[4,505],[5,391],[6,303],[7,234],[8,181],[9,140],[10,108],[11,97],[13,86],[17,77],[21,69],[25,61],[33,55],[44,49]]]
  ]){
    const room=new TournamentRoom({id:'large-go',seats:8,tournament:{flipGoFinal:true,goQualifiers:count,prizePool:pool},ops:{}});
    const awards=room.payouts();
    assert.equal(awards.length,count);
    assert.equal(awards.reduce((sum,p)=>sum+p.amount,0),pool);
    for(let i=0;i<count;i++)assert.deepEqual(awards[i],{place:i+1,amount:bands.find(([last])=>i+1<=last)[1]});
  }
});
test('04:05 Go uses the pre-deal place prizes for the observed three- and five-player pools',()=>{
  for(const [pool,amounts] of [[102600,[43371,33442,25787]],[40000,[12589,9706,7484,5771,4450]]]){
    const room=new TournamentRoom({id:'closed-go',seats:8,tournament:{flipGoFinal:true,goQualifiers:amounts.length,prizePool:pool},ops:{}});
    assert.deepEqual(room.payouts().map(p=>p.amount),amounts);
  }
});

test('live 06:05 mobile Go posts the complete 200 pool across fifteen places',()=>{
 const amounts=[3901,3133,2522,2030,1634,1315,1058,852,686,552,509,470,470,434,434];
 assert.deepEqual(new TournamentRoom({id:'mobile-fifteen',seats:8,tournament:{flipGoFinal:true,goQualifiers:15,prizePool:20000},ops:{}}).payouts(),amounts.map((amount,i)=>({place:i+1,amount})));
 assert.equal(amounts.reduce((a,b)=>a+b,0),20000);
});

test('completed 10:05 mobile Go pays the observed 1017.45 pool to fifteen qualifiers',()=>{
 const amounts=[19812,15940,12831,10328,8314,6692,5387,4336,3490,2809,2594,2395,2395,2211,2211];
 assert.equal(amounts.reduce((a,b)=>a+b,0),101745);
 const room=new TournamentRoom({id:'mobile-fifteen-second-pool',seats:8,tournament:{flipGoFinal:true,goQualifiers:15,prizePool:101745},ops:{}});
 assert.deepEqual(room.payouts().map(p=>p.amount),amounts);
});

test('large configured Play Money pools preserve exact per-player rounding',()=>{
 const pool=199999999999770;
 const room=new TournamentRoom({id:'large-priced-go',seats:8,tournament:{flipGoFinal:true,goQualifiers:15,prizePool:pool},ops:{}});
 // Independently calculated integer quotients and largest remainders.
 assert.deepEqual(room.payouts().map(r=>r.amount),[39009999999955,31329999999964,25219999999971,20299999999977,16339999999981,13149999999985,10579999999988,8519999999990,6859999999992,5519999999994,5089999999994,4699999999995,4699999999994,4339999999995,4339999999995]);
});

test('large fallback fields keep each whole-chip award exact',()=>{
 const pool=199999999999930;
 const room=new TournamentRoom({id:'large-fallback-go',seats:8,tournament:{flipGoFinal:true,goQualifiers:5000,prizePool:pool},ops:{}});
 const awards=room.payouts();
 assert.equal(awards[1107].amount,62275544890);
 assert.equal(awards.reduce((sum,r)=>sum+r.amount,0),pool);
});

test('09:05 mobile Go posts all 46 places from its locked 64.91 pool',()=>{
 const amounts=[1080,825,640,497,385,299,232,180,140,108,96,85,85,...Array(4).fill(75),...Array(4).fill(67),...Array(4).fill(59),...Array(8).fill(53),...Array(13).fill(47)];
 assert.equal(amounts.length,46);assert.equal(amounts.reduce((a,b)=>a+b,0),6491);
 const room=new TournamentRoom({id:'mobile-forty-six',seats:8,tournament:{flipGoFinal:true,goQualifiers:46,prizePool:6491},ops:{}});
 assert.deepEqual(room.payouts().map(r=>r.amount),amounts);
});

test('13:05 mobile Go posts all 68 places from its locked 100 pool',()=>{
 const amounts=[1394,1083,862,687,547,436,347,276,220,175,150,129,129,...Array(4).fill(111),...Array(4).fill(95),...Array(4).fill(81),...Array(8).fill(70),...Array(8).fill(60),...Array(27).fill(51)];
 assert.equal(amounts.length,68);assert.equal(amounts.reduce((a,b)=>a+b,0),10000);
 const room=new TournamentRoom({id:'mobile-sixty-eight',seats:8,tournament:{flipGoFinal:true,goQualifiers:68,prizePool:10000},ops:{}});
 assert.deepEqual(room.payouts().map(r=>r.amount),amounts);
});

// Source: Romanian mobile completed 14:05 Go, 30 November 2026.
// Main detail shows all lower bands; Players confirms individual top places.
test('14:05 mobile Go pays all 76 posted places from its locked 125 pool',()=>{
 const bands=[[1,1609],[2,1271],[3,1024],[4,825],[5,665],[6,536],[7,431],[8,348],[9,280],[10,225],[11,192],[13,164],[17,140],[21,119],[25,102],[33,87],[41,74],[57,63],[76,54]];
 const expected=Array.from({length:76},(_,i)=>({place:i+1,amount:bands.find(([last])=>i+1<=last)[1]}));
 const room=new TournamentRoom({id:'mobile-seventy-six',seats:8,tournament:{flipGoFinal:true,goQualifiers:76,prizePool:12500},ops:{}});
 assert.deepEqual(room.payouts(),expected);
 assert.equal(room.payouts().reduce((sum,p)=>sum+p.amount,0),12500);
});

// PLAYGG RO, 2 December 2026 06:40, pre-start 07:05 Go preview.
// This snapshot is provisional: later flights can change the field and ladder.
test('native fourteen-qualifier Go preview preserves every posted award in its 50 pool',()=>{
 const amounts=[973,785,638,519,422,343,278,226,184,149,132,117,117,117];
 assert.equal(amounts.reduce((sum,n)=>sum+n,0),5000);
 const room=new TournamentRoom({id:'native-fourteen-preview',seats:8,
   tournament:{flipGoFinal:true,goQualifiers:14,prizePool:5000},ops:{}});
 assert.deepEqual(room.payouts(),amounts.map((amount,i)=>({place:i+1,amount})));
});
