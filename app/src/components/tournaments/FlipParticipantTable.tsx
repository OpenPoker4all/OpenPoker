import {FlipTableScene, type FlipPosting} from './FlipTableScene';

type Hand = {r:string;s:string}[];
type Seat = {seat:number;nick?:string;stack:number;bonus?:number;hand:Hand};

export function FlipParticipantTable({deal}:{deal:Seat & {opponents?:Seat[];posting?:FlipPosting;deadline?:string;discardOpensAt?:string|null}}){
 // Seat numbers are persisted by the session; never guess the player's position.
 if(!Number.isInteger(deal.seat)||!deal.hand?.length)return null;
 // Previously booked nine-seat flights retain the complete text view below.
 if([deal,...(deal.opponents||[])].some(p=>p.seat>7))return null;
 const players=[deal,...(deal.opponents||[])].map(p=>({
  id:p.seat,seat:p.seat,nick:p===deal?`You${p.nick?' · '+p.nick:''}`:p.nick||`Seat ${p.seat+1}`,
  stack:p.stack+(p.bonus||0),bonus:p.bonus||0,state:'active',cards:p.hand,
 }));
 return <FlipTableScene table={{state:'discard',players,showdown:null,posting:deal.posting,deadline:deal.deadline,discardOpensAt:deal.discardOpensAt}}/>;
}
