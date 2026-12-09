import { makeDeck, shuffle, bestHoldem, compareScores } from './poker.js';
import { buildPots } from './pots.js';
// Flip & Go rules: the opening hand is an all-in flip; later hands use normal tournament play.
export const FLIP_MODE = 'FLIP';
export const isFlipTournament = (tournament) => tournament?.mode === FLIP_MODE;
export const isFlipOpeningHand = (tournament, handNo) => isFlipTournament(tournament) && Number(handNo) === 1;
export const flipConfig = Object.freeze({ mode: FLIP_MODE, openingHand: 'three-card-discard-two-boards', settlement: 'paid-go-stage' });

// The reference Flip Stage contract: each player chooses one card to discard and the
// all-in is run on two boards. These pure helpers are deliberately deterministic so the
// eventual flight/Go orchestration can persist choices and replay qualification safely.
export function discardOne(cards, discard) {
  if (!Array.isArray(cards) || cards.length !== 3 || !Number.isInteger(discard) || discard < 0 || discard > 2) throw new RangeError('Flip Stage requires three cards and one discard');
  return cards.filter((_, index) => index !== discard);
}

export function qualifyFlipFlights(flights, qualifyingPerFlight = 1) {
  if (!Array.isArray(flights) || !Number.isInteger(qualifyingPerFlight) || qualifyingPerFlight < 1) throw new RangeError('Invalid Flip Stage flights');
  return flights.flatMap((flight, flightIndex) => (flight.winners || []).slice(0, qualifyingPerFlight).map((winner) => ({ ...winner, flightIndex })));
}

export function combineGoStacks(qualifiers) {
  const combined = new Map();
  for (const q of qualifiers || []) combined.set(q.id, (combined.get(q.id) || 0) + Number(q.stack || 0));
  return [...combined.entries()].map(([id, stack]) => ({ id, stack }));
}

// Seats are in odd-chip order. Each board gets its own share of each side pot.
export function timedFlipDiscard(_player,cards){
  const pair=cards.find(c=>cards.filter(v=>v.v===c.v).length===2);
  if(pair)return cards.findIndex(c=>c.v!==pair.v);
  return cards.findIndex(c=>c.v===Math.min(...cards.map(x=>x.v)));
}
export function dealFlipBoards(deck, activeSeats) {
  return Array.from({length: activeSeats > 2 ? 2 : 1}, () => deck.splice(0,5));
}
export function runFlipFlight(players, {rng, chooseDiscard=timedFlipDiscard}={}) {
  if(players.length<2 || players.length>9 || new Set(players.map(p=>p.id)).size!==players.length ||
     players.some(p=>!Number.isSafeInteger(p.stack)||p.stack<=0)) throw Error('Invalid Flip flight');
  const deck=shuffle(makeDeck(),rng);
  const discarded=[],seats=players.map(p=>{
    const three=deck.splice(0,3), index=chooseDiscard(p,three.slice());
    const hole=discardOne(three,index);discarded.push({id:p.id,card:three[index]});
    return {...p,hole};
  });
  const boards=dealFlipBoards(deck,players.length);
  return resolveFlipBoards(seats,boards,discarded);
}

export function resolveFlipBoards(seats,boards,discarded){
  const {pots,returns}=buildPots(seats.map(p=>({key:p.id,amount:p.stack,folded:false})));
  const stacks=new Map(seats.map(p=>[p.id,0]));const gains=[];
  for(const r of returns)stacks.set(r.key,r.amount);
  for(const pot of pots) for(const [b,board] of boards.entries()){
    const ranked=seats.filter(p=>pot.eligible.includes(p.id)).map(p=>({id:p.id,score:bestHoldem(p.hole,board).score}));
    const best=ranked.reduce((a,v)=>compareScores(v.score,a.score)>0?v:a);
    const tied=ranked.filter(p=>compareScores(p.score,best.score)===0);
    const pool=Math.floor(pot.amount/boards.length)+Number(b<pot.amount%boards.length);
    tied.forEach((p,i)=>{const n=Math.floor(pool/tied.length)+Number(i<pool%tied.length);stacks.set(p.id,stacks.get(p.id)+n);gains.push({id:p.id,board:b,amount:n});});
  }
  return {discarded,boards,seats,gains,returns,winners:[...stacks].filter(([,s])=>s>0).map(([id,stack])=>({id,stack})),pot:seats.reduce((n,p)=>n+p.stack,0)};
}

// Settlement records retain the historical gross commitment in `pot` for replay.
// A displayed pot contains only contested chips; unmatched chips are returned.
export function flipPotSummary(settlement) {
  const returned = (settlement.returns || []).reduce((n, r) => n + r.amount, 0);
  return {pot: settlement.pot - returned, totalCommitted: settlement.pot};
}

// Older hand rows used gross commitments as their pot. Project them without
// rewriting the immutable history; contested-v1 rows already use contested pots.
export function flipHistoryPot(pot, result, meta) {
  return meta?.stage === 'flip' && meta.potSemantics !== 'contested-v1'
    ? flipPotSummary({pot, returns: result.returns}).pot : pot;
}
