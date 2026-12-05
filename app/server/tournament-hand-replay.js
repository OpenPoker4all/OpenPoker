// Rebuilds who knocked out whom and the finishing order of a tournament from its saved hands,
// independently of the payout code, so tests can check every bounty and prize went to the
// right player (not only that the totals balance).

const parse = (text) => (typeof text === 'string' ? JSON.parse(text) : text);

/** Players who put chips in (an ante counts), did not fold, and ended the hand with nothing. */
function bustedIn(players, ante) {
  return players.filter((p) => !p.folded && p.stack === 0 && p.totalBet + ante(p.id) > 0);
}

/**
 * The winners of the last pot a busted player could win (GG's knockout rule). Pots are layered
 * by the live players' contribution levels, so the busted player's last pot is the layer at
 * their own total bet.
 */
function knockoutWinners(players, winners, busted) {
  const levels = [...new Set(players.filter((p) => !p.folded && p.totalBet > 0).map((p) => p.totalBet))].sort((a, b) => a - b);
  const potIndex = levels.indexOf(busted.totalBet);
  if (winners.some((w) => w.potIndex === undefined)) throw new Error(`hand result has no pot index: ${JSON.stringify(winners)}`);
  return [...new Set(winners.filter((w) => w.potIndex === potIndex && w.id !== busted.id && w.amount > 0).map((w) => w.id))];
}

/**
 * @param {{hand_no:number, table_id:string, players:string|object[], result:string|object, meta?:string|object}[]} hands in play order
 * @param {{ maxSurvivors?: number }} [options] a satellite stops once the players left equal its
 *   seats, so up to that many can still be in (listed first, in no particular order)
 * @returns {{ knockouts: {handNo:number, tableId:string, bustedId:number, winners:number[]}[], places: number[] }}
 *   places[0] is the winner; then the players whose last bust came latest. Players busted in the
 *   same hand rank by the bigger stack they started it with, then (equal stacks) by the seat
 *   nearer after the button.
 */
export function replayTournament(hands, { maxSurvivors = 1 } = {}) {
  const knockouts = [];
  const lastBust = new Map();
  const lastSeen = new Map();
  hands.forEach((hand, order) => {
    const players = parse(hand.players);
    const result = parse(hand.result) || {};
    const meta = parse(hand.meta) || {};
    const size = Number(meta.tableSeats) || 0;
    const seatOrder = (seat) => (size && Number.isInteger(meta.button) ? (((seat - meta.button - 1) % size) + size) % size : 0);
    for (const p of players) lastSeen.set(p.id, order);
    // A big blind ante is posted outside totalBet (meta.bbAnte, or meta.deadAnte for the dead
    // table ante): it was still part of the stack the player started the hand with.
    const ante = (id) => [meta.bbAnte, meta.deadAnte].reduce((sum, a) => sum + (a?.id === id ? Number(a.amount) || 0 : 0), 0);
    for (const busted of bustedIn(players, ante)) {
      knockouts.push({ handNo: hand.hand_no, tableId: hand.table_id, bustedId: busted.id, winners: knockoutWinners(players, result.winners || [], busted) });
      lastBust.set(busted.id, { order, startStack: busted.totalBet + ante(busted.id), seatOrder: seatOrder(busted.seat) });
    }
  });
  const endedOut = (id) => lastBust.get(id)?.order === lastSeen.get(id);
  const finals = [...lastBust.entries()]
    .filter(([id]) => endedOut(id))
    .sort(([, a], [, b]) => b.order - a.order || b.startStack - a.startStack || a.seatOrder - b.seatOrder)
    .map(([id]) => id);
  const champions = [...lastSeen.keys()].filter((id) => !endedOut(id));
  if (champions.length < 1 || champions.length > maxSurvivors) throw new Error(`expected 1 to ${maxSurvivors} players left, got ${JSON.stringify(champions)}`);
  return { knockouts, places: [...champions, ...finals] };
}
