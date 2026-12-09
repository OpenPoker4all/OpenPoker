// Completed Romanian $3 and $20 Go events on 30 November 2026 (02:05 and 01:05).
// Scale these observed shares to whole PLAY by largest remainder; operator
// rounding at other pool sizes has not been independently established.
const ladders=new Map([
  // 14:05 Romanian0.05 Go, completed: 76 posted places, locked125 pool.
  [76,[1609,1271,1024,825,665,536,431,348,280,225,192,164,164,...Array(4).fill(140),...Array(4).fill(119),...Array(4).fill(102),...Array(8).fill(87),...Array(8).fill(74),...Array(16).fill(63),...Array(19).fill(54)]],
  // 13:05 Romanian0.05 Go: all68 posted places in the locked100 pool.
  [68,[1394,1083,862,687,547,436,347,276,220,175,150,129,129,...Array(4).fill(111),...Array(4).fill(95),...Array(4).fill(81),...Array(8).fill(70),...Array(8).fill(60),...Array(27).fill(51)]],
  // 09:05 Romanian0.05 Go: locked6491minor-unit pool; all46 posted places directly observed.
  [46,[1080,825,640,497,385,299,232,180,140,108,96,85,85,...Array(4).fill(75),...Array(4).fill(67),...Array(4).fill(59),...Array(8).fill(53),...Array(13).fill(47)]],
  // Live Romanian 06:05 0.50 Go: 15 paid qualifiers, locked 200 pool.
  [15,[3901,3133,2522,2030,1634,1315,1058,852,686,552,509,470,470,434,434]],
  // Pre-start previews only: these two fields were not observed at settlement.
  [2,[28231,21769]],
  // 04:05 Romanian $20 Go: posted place prizes before the three-way deal.
  [3,[43371,33442,25787]],
  [17,[1145,913,733,589,473,380,305,245,197,158,142,128,128,116,116,116,116]],
  // 03:05 $20 event: all five qualified, late registration closed, prizes posted.
  [5,[58597,45182,34840,26865,20716]],
  [7,[84794,65901,51219,39809,30940,24047,18690]],
  // 03:05 $3 event: eight remaining from nine; ninth place eliminated.
  [9,[12703,10411,8537,6999,5739,4706,3858,3163,2594]],
  [10,[16253,13154,10648,8620,6978,5649,4573,3702,2997,2426]],
  // 02:05 $0.50 Go, completed: 24 paid places, $365.28.
  [24,[6625,5240,4149,3285,2601,2059,1630,1291,1022,809,719,640,640,...Array(4).fill(569),...Array(7).fill(506)]],
  // 03:05 $0.05 Go, locked: $65.38. Tenth ($1.08) and eleventh ($0.97) both visible with 21 players left.
  [44,[1103,844,653,505,391,303,234,181,140,108,97,86,86,...Array(4).fill(77),...Array(4).fill(69),...Array(4).fill(61),...Array(8).fill(55),...Array(11).fill(49)]],
  [13,[20087,16309,13246,10759,8738,7097,5764,4682,3802,3088,2802,2543,2543]],
]);
export function observedFlipPrizes(pool,qualifiers){
  // Exact settled pools take precedence over scaling a previously rounded
  // ladder. Other pool sizes still have no independently established formula.
  // Romanian 07:05 Go preview, 2 December 2026 06:40: all 14 places
  // observed at this exact pool; other-pool rounding remains unverified.
  // Romanian 07:05 Go, 2 December: all44 locked places observed.
  // In particular tenth95/eleventh84 cannot be recovered by scaling
  // the rounded6538 ladder; do not generalize this exact-pool observation.
  const weights=qualifiers===44 && pool===5720
    ? [971,738,571,442,342,265,205,158,122,95,84,75,75,...Array(4).fill(67),...Array(4).fill(60),...Array(4).fill(53),...Array(8).fill(48),...Array(11).fill(43)]
    : qualifiers===14 && pool===5000
    ? [973,785,638,519,422,343,278,226,184,149,132,117,117,117]
    : qualifiers===15 && pool===101745
    ? [19812,15940,12831,10328,8314,6692,5387,4336,3490,2809,2594,2395,2395,2211,2211]
    : qualifiers===5 && pool===40000?[12589,9706,7484,5771,4450]:ladders.get(qualifiers);
  if(!weights)return null;
  const total=BigInt(weights.reduce((n,w)=>n+w,0)),chips=BigInt(pool);
  const rows=weights.map((w,i)=>({place:i+1,amount:Number(chips*BigInt(w)/total),remainder:chips*BigInt(w)%total}));
  const extra=pool-rows.reduce((n,r)=>n+r.amount,0);
  const order=[...rows].sort((a,b)=>a.remainder===b.remainder?a.place-b.place:a.remainder>b.remainder?-1:1);
  for(let i=0;i<extra;i++)order[i].amount++;
  return rows.map(({place,amount})=>({place,amount}));
}


// One ladder for live Go awards and the changing pre-start qualifier preview.
export function flipGoPrizes(pool,field,legacy=false){
  const observed=!legacy && observedFlipPrizes(pool,field);
  if(observed)return observed;
  if(field===1)return [{place:1,amount:pool}];
  if(field===2){const second=Math.floor(pool*0.4);return [{place:1,amount:pool-second},{place:2,amount:second}];}
  // Every Go qualifier is in the money. Use descending place weights
  // and give rounding chips to the winner.
  const weights=field*(field+1)/2;
  const prizes=Array.from({length:field},(_,i)=>({place:i+1,amount:Number(BigInt(pool)*BigInt(field-i)/BigInt(weights))}));
  prizes[0].amount+=pool-prizes.reduce((sum,p)=>sum+p.amount,0);
  return prizes;
}

/**
 * A nine-player private Flip booking that skips directly to regular poker pays
 * the existing private three-place 50/30/20 contract. Calculate in integer space and
 * leave every rounding chip with first place.
 */
export function skippedFlipPrizes(pool){
  if(!Number.isSafeInteger(pool)||pool<0)throw new RangeError('pool must be a non-negative safe integer');
  const chips=BigInt(pool);
  const second=chips*30n/100n;
  const third=chips*20n/100n;
  return [chips-second-third,second,third].map((amount,i)=>({place:i+1,amount:Number(amount)}));
}
