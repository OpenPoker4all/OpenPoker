// How a bot picks a move, and the record of why. The numbers a player is shown after the
// hand are the ones the move was made with, never a story written afterwards.

const VALUE_RAISE_MARGIN = 0.28;
const VALUE_RAISE_CAP = 0.82;
const VALUE_RAISE_FLOOR = 0.55;
const CALL_MARGIN = 0.05;
const GAMBLE_CALL_RATE = 0.08;
const BLUFF_RATE = 0.10;
const MAX_NOTES = 40;

const percent = (share) => Math.round(share * 100);

/** Share of the final pot a call costs: the win chance at which calling breaks even. */
export const callPrice = (call, pot) => (call > 0 ? call / (pot + call) : 0);

/**
 * @param spot equity 0..1 (already corrected by learning), call, pot, bb, minRaise, currentBet,
 *   bet and stack of the bot, aggression 0..1, rnd 0..1, aof for All-in or Fold tables.
 * @returns {{action:string, amount:number, reason:string}}
 */
export function decideBotMove(spot) {
  const { equity, call, pot, rnd, aof } = spot;
  if (aof) {
    if (equity > 0.5 + (rnd - 0.5) * 0.2) return { action: 'allin', amount: 0, reason: 'shove' };
    return call > 0 ? { action: 'fold', amount: 0, reason: 'no_shove' } : { action: 'check', amount: 0, reason: 'check' };
  }
  return call > 0 ? facingBet(spot, callPrice(call, pot)) : checkedTo(spot);
}

function facingBet({ equity, pot, bb, minRaise, currentBet, bet, stack, rnd }, price) {
  if (equity > Math.min(VALUE_RAISE_CAP, price + VALUE_RAISE_MARGIN) && equity > VALUE_RAISE_FLOOR) {
    const size = Math.round((currentBet + Math.max(minRaise, pot * 0.55)) / bb) * bb;
    const amount = Math.min(bet + stack, Math.max(currentBet + minRaise, size));
    if (amount >= bet + stack) return { action: 'allin', amount, reason: 'value' };
    return { action: 'raise', amount, reason: 'value' };
  }
  if (equity > price + CALL_MARGIN) return { action: 'call', amount: 0, reason: 'price_good' };
  if (rnd < GAMBLE_CALL_RATE) return { action: 'call', amount: 0, reason: 'gamble' };
  return { action: 'fold', amount: 0, reason: 'price_bad' };
}

function checkedTo({ equity, pot, bb, currentBet, bet, stack, aggression, rnd }) {
  const strong = equity > 0.62 + (1 - aggression) * 0.12;
  if (!strong && rnd >= BLUFF_RATE) return { action: 'check', amount: 0, reason: 'check' };
  const reason = strong ? 'value' : 'bluff';
  const size = Math.round((pot * (0.45 + rnd * 0.5)) / bb) * bb + bb;
  const amount = Math.max(bb, Math.min(bet + stack, size));
  if (amount >= bet + stack) return { action: 'allin', amount, reason };
  return amount <= currentBet ? { action: 'call', amount, reason: 'check' } : { action: 'raise', amount, reason };
}

/** One explained move, as sent to the table once the hand is over. Holds no cards. */
export function moveNote({ seat, nick, street, move, equity, learned, call, pot }) {
  return {
    seat, nick, street, action: move.action, reason: move.reason,
    win: percent(equity), price: call > 0 ? percent(callPrice(call, pot)) : null, learned: percent(learned) || 0,
  };
}

/** A new list with the note added; a very long hand keeps its latest moves. */
export const withNote = (notes, note) => [...notes, note].slice(-MAX_NOTES);
