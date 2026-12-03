import {flipGoLevels} from './flip-go-blinds.js';

const LEVEL_MS=5*60*1000;
const clockwise=(seats,after)=>seats.find(seat=>seat>after)??seats[0];

export function flipPostingLevel(createdAt,handAt){
  const created=typeof createdAt==='number'?createdAt:Date.parse(createdAt);
  const hand=typeof handAt==='number'?handAt:Date.parse(handAt);
  const elapsed=Math.max(0,hand-created);
  return Math.min(flipGoLevels.length,Math.floor(elapsed/LEVEL_MS)+1);
}

export function nextFlipButton(seats,button){
  const occupied=[...seats].sort((a,b)=>a-b);
  if(!occupied.length)throw Error('Flip posting needs players');
  return clockwise(occupied,button);
}

export function flipPosting(players,{button,level}){
  if(!Array.isArray(players)||players.length<2)throw Error('Flip posting needs at least two players');
  const ordered=[...players].sort((a,b)=>a.seat-b.seat);
  const seats=ordered.map(p=>p.seat);
  if(new Set(seats).size!==seats.length||!seats.includes(button))throw Error('Flip posting button must be occupied');
  const blinds=flipGoLevels[level-1];
  if(!blinds)throw Error('Invalid Flip posting level');
  const smallBlindSeat=ordered.length===2?button:clockwise(seats,button);
  const bigBlindSeat=clockwise(seats,smallBlindSeat);
  const postedPlayers=ordered.map(({userId,seat,stack})=>{
    if(!Number.isSafeInteger(stack)||stack<0)throw Error('Invalid Flip posting stack');
    const ante=Math.min(stack,blinds.ante),afterAnte=stack-ante;
    const blind=Math.min(afterAnte,seat===smallBlindSeat?blinds.sb:seat===bigBlindSeat?blinds.bb:0);
    return {userId,seat,ante,blind,posted:ante+blind,behind:afterAnte-blind};
  });
  return {
    button,level,...blinds,smallBlindSeat,bigBlindSeat,
    postedPot:postedPlayers.reduce((sum,p)=>sum+p.posted,0),players:postedPlayers,
  };
}
