// The Play Money event defines a funded envelope list. No bounty is open in Rush.
export function mysteryBattleAwards(stage, eliminated, pots, draw) {
  if(stage==='rush') return [];
  if(stage!=='final') throw Error('Invalid Mystery Battle stage');
  return eliminated.map(p=>{
    const pot=pots.findLast(v=>v.eligible.includes(p.id));
    const winners=pot?.winners.filter(w=>w.id!==p.id && w.invested>=p.totalBet);
    if(!winners?.length) throw Error('Missing covering pot winner');
    const amount=draw();
    if(!Number.isSafeInteger(amount)||amount<=0)throw Error('Invalid envelope');
    return {eliminated:p.id,amount,shares:winners.map((w,i)=>({id:w.id,amount:Math.floor(amount/winners.length)+Number(i<amount%winners.length)}))};
  });
}
