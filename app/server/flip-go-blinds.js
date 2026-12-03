// Romanian Go lobby, 30 Nov 2026. Every row lasts five minutes.
// The ante is posted per player; several levels have rounded antes.
const small=[100,120,150,200,250,300,400,500,600,800,1000,1200,1500,2000,2500,3000,4000,5000,6000,7000,8000,10000,12000,14000,20000,25000,30000,40000,50000,60000,70000,80000,100000,120000,140000,200000,250000,300000,400000,500000,600000,700000,800000,1000000,1200000,1400000,2000000,2500000,3000000,4000000,5000000,6000000,7000000,8000000,10000000,12000000,14000000,20000000,25000000,30000000,40000000,50000000];
const rounded={3:40,5:60,6:80,13:350,26:6000,37:60000,48:600000,59:6000000};
export const flipGoLevels=small.map((sb,i)=>({sb,bb:2*sb,ante:rounded[i+1]??sb/4}));
// Select a posted level at or below the 40-BB target. This reproduces the
// observed 44,500-chip average opening at level 8 (500/1,000, ante 125).
export function flipGoOpeningLevel(average){
  return Math.max(1,flipGoLevels.findLastIndex(l=>l.bb<=average/40)+1);
}
