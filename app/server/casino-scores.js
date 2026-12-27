export const blackjackTotal = (cards) => {
  let sum = cards.reduce((a, c) => a + (c.v === 14 ? 11 : c.v >= 10 ? 10 : c.v), 0);
  let aces = cards.filter((c) => c.v === 14).length;
  while (sum > 21 && aces > 0) { sum -= 10; aces--; }
  return sum;
};

export const baccaratTotal = (cs) => cs.reduce((a, c) => a + (c.v === 14 ? 1 : c.v >= 10 ? 0 : c.v), 0) % 10;

export function finishBaccarat(player, banker, deck) {
  const pt = baccaratTotal(player), bt = baccaratTotal(banker);
  if (pt >= 8 || bt >= 8) return;
  if (pt >= 6) {
    if (bt <= 5) banker.push(deck.pop());
    return;
  }
  player.push(deck.pop());
  const third = baccaratTotal(player.slice(-1));
  if (bt <= 2 || (bt === 3 && third !== 8) || (bt === 4 && third >= 2 && third <= 7)
    || (bt === 5 && third >= 4 && third <= 7) || (bt === 6 && third >= 6 && third <= 7)) banker.push(deck.pop());
}

const NATURAL_PAYS = 2.5;

/** Plays the dealer's hand and settles a finished blackjack hand. A doubled hand carries a second, equal stake. */
export function settleBlackjack(hand, doubled = false) {
  const extraStake = doubled ? hand.bet : 0;
  const stake = hand.bet + extraStake;
  const playerTotal = blackjackTotal(hand.player);
  if (playerTotal <= 21) while (blackjackTotal(hand.dealer) < 17) hand.dealer.push(hand.deck.pop());
  const dealerTotal = blackjackTotal(hand.dealer);
  const natural = hand.player.length === 2 && playerTotal === 21;
  const outcome = playerTotal > 21 ? { payout: 0, result: 'bust' }
    : dealerTotal > 21 || playerTotal > dealerTotal ? { payout: natural ? Math.floor(stake * NATURAL_PAYS) : stake * 2, result: 'win' }
      : playerTotal === dealerTotal ? { payout: stake, result: 'push' } : { payout: 0, result: 'lose' };
  return { ...outcome, playerTotal, dealerTotal, extraStake };
}
