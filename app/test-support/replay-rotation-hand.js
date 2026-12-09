import assert from 'node:assert/strict';
import { PokerTable } from '../server/table.js';

const card = s => ({ r:s[0], s:s[1], v:'23456789TJQKA'.indexOf(s[0])+2 });

// Resume at the settlement boundary, after the last bet but before any chips
// have been awarded. Never seed a stack or a winner from the recorded payout.
export function replayHoldem(hand, openingStacks) {
  const stage = hand.meta.mysteryBattle?.stage;
  // Legacy timeout shootouts packed their contenders into contiguous seats.
  // New histories record capacity, including any empty seats at the button.
  const legacyShootout = stage === 'shootout' && hand.meta.tableSeats == null;
  const occupied = hand.players.map(p=>p.seat).sort((a,b)=>a-b);
  if(legacyShootout) assert.ok(occupied.length>=2 && occupied.every((seat,i)=>seat===i),hand.hand_id+' ambiguous legacy shootout capacity');
  const seats = hand.meta.tableSeats ?? (legacyShootout ? occupied.length : stage === 'final' ? 9 : stage === 'rush' ? 5 : 6);
  assert.ok(Number.isSafeInteger(seats) && seats>=2,hand.hand_id+' invalid recorded capacity');
  const table = new PokerTable({id:hand.table_id, name:'Replay', game:'holdem', seats,
    sb:1, bb:2, min_buyin:1, max_buyin:18000, rakePercent:0});
  table.button = hand.meta.button;
  table.board = hand.result.board.map(card);
  table.street = 'river';
  table.saveHand = () => {};
  for (const p of hand.players.filter(p => p.inHand)) {
    const opening = openingStacks.get(p.id);
    assert.ok(Number.isInteger(opening) && opening >= p.totalBet, hand.hand_id+' unfunded bet');
    table.sit({id:p.id, nick:p.nick},p.seat,opening);
    Object.assign(table.seats[p.seat].player,{ inHand:true, folded:p.folded,
      cards:p.cards.map(card), stack:opening-p.totalBet, totalBet:p.totalBet, bet:0, winAmount:0 });
  }
  table.pot = hand.players.filter(p=>p.inHand).reduce((total,p)=>total+p.totalBet,0);
  if (hand.result.reason === 'fold') {
    const live = table.activePlayers().filter(s=>!s.player.folded);
    assert.equal(live.length,1,hand.hand_id);
    table.finishByFold(live[0]);
  } else {
    assert.equal(hand.result.reason,'showdown',hand.hand_id);
    table.doShowdown();
  }
  return table;
}
