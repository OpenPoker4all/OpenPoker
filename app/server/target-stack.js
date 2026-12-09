// Input order is clockwise after the button. Only participants from this hand
// may receive its surplus. Each wave settles simultaneous qualifiers together.
export function settleTargetStack(players, target) {
  if (!Number.isSafeInteger(target) || target <= 0) throw Error('Invalid target stack');
  const ids=new Set();
  const field=players.map(p=>{
    if (ids.has(p.id)||!Number.isSafeInteger(p.stack)||p.stack<0) throw Error('Invalid satellite field');
    ids.add(p.id);
    return {...p};
  });
  const awards=[], transfers=[];
  let unassigned=0;
  while(true){
    const reached=field.filter(p=>p.inHand && p.stack>=target);
    if(!reached.length) break;
    let excess=0;
    for(const p of reached){
      awards.push(p.id);excess+=p.stack-target;p.stack=0;
    }
    const live=field.filter(p=>p.inHand && p.stack>0);
    if(!live.length){unassigned+=excess;break;}
    const share=Math.floor(excess/live.length);
    live.forEach((p,i)=>{
      const gain=share+Number(i<excess%live.length);
      if(gain){p.stack+=gain;transfers.push({id:p.id,amount:gain});}
    });
  }
  return {awards,transfers,players:field,removed:awards.length*target,unassigned};
}
