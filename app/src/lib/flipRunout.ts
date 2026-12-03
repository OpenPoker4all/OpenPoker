export type FlipRunoutTiming={settledAt?:string;endsAt?:string};

// Presentation within the existing hold; settlement and the next-deal clock stay server-owned.
// These intervals approximate the observed sequence, not PLAYGG's exact animation timings.
export function flipRunoutProgress(timing:FlipRunoutTiming,boards:number,now:number){
 const start=Date.parse(timing.settledAt||''),end=Date.parse(timing.endsAt||'');
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return {cards:Array(boards).fill(5) as number[],awards:true,clear:false};
 const elapsed=Math.max(0,now-start),scale=(end-start)/18000;
 const cards=Array.from({length:boards},(_,i)=>{
  const at=elapsed/scale-i*6000;
  return at>=5000?5:at>=3500?4:at>=2000?3:0;
 });
 const awards=elapsed>=Math.min(boards*6000*scale,(end-start)*2/3);
 // A one-board Flip clears the felt before the next forced bets appear.
 const clear=boards===1 && awards && elapsed>=end-start-Math.min(2250,(end-start)/8);
 return {cards,awards,clear};
}

// Use the original deal time so reconnecting never restarts the reveal.
export function flipDealtCards(elapsed:number,remaining:number,reducedMotion:boolean){
 if(!Number.isFinite(elapsed)||!Number.isFinite(remaining)||remaining<=3500||reducedMotion)return 3;
 return elapsed>=1250?3:elapsed>=1050?2:elapsed>=850?1:0;
}
