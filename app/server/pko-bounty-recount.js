// Recounts a funded PKO's bounty ledger from its saved hands, independently of the table that
// paid it, so a test can check each knockout went to the right player at the right size (not
// only that the totals balance).
import { buildPots } from './pots.js';

const parse = (text) => (typeof text === 'string' ? JSON.parse(text) : text);

/**
 * The pots of a saved hand, main pot first, each with the players who could win it.
 *
 * A big blind ante (meta.bbAnte) is saved inside its poster's totalBet, but it is not a bet:
 * nobody has to match it, so it opens no side pot and sits in the main pot (table.js wager()).
 * Counted as a bet it lifts a short big blind level with players who bet more, merging the side
 * pot they contested into the main pot the big blind won.
 */
export function savedHandPots(hand) {
  const players = parse(hand.players);
  const ante = (parse(hand.meta) || {}).bbAnte;
  const bet = (p) => p.totalBet - (ante?.id === p.id ? Number(ante.amount) || 0 : 0);
  return buildPots(players.map((p) => ({ key: p.id, amount: bet(p), folded: p.folded }))).pots;
}

/** Splits `total` by what each winner took from the deciding pot, largest remainders first. */
function byPotShare(total, winners) {
  const pot = winners.reduce((sum, w) => sum + w.amount, 0);
  const parts = winners.map((w, index) => ({ index, amount: Math.floor(total * w.amount / pot), rem: total * w.amount % pot }));
  const left = total - parts.reduce((sum, part) => sum + part.amount, 0);
  const bumped = new Set([...parts].sort((a, b) => b.rem - a.rem).slice(0, left).map((part) => part.index));
  return parts.map((part) => part.amount + (bumped.has(part.index) ? 1 : 0));
}

/**
 * Who knocked out whom in one saved hand: each busted player with the winners of the last pot
 * that player could win. For a freezeout: ending a hand with no chips is being out.
 */
export function savedHandKnockouts(hand) {
  const players = parse(hand.players);
  const winners = (parse(hand.result) || {}).winners || [];
  const pots = savedHandPots(hand);
  return players.filter((p) => p.inHand && p.stack === 0).map((busted) => {
    const last = pots.findLastIndex((pot) => pot.eligible.includes(busted.id));
    return { busted, winners: winners.filter((w) => (w.potIndex ?? 0) === last && w.id !== busted.id && w.amount > 0) };
  });
}

/**
 * GG's progressive knockout rule over the saved hands: a busted player's bounty goes to the
 * winner(s) of the last pot that player could win; half is paid at once (the odd chip too) and
 * half is added to the winner's own bounty. The last player standing keeps their bounty.
 *
 * Hands are taken in the order they were saved, which is the order the server awards them in
 * as long as no award is held up: a table writes a hand's awards 5.8 s after saving it
 * (handPacing.js) and before it deals again, and a hand its winner joins at another table is
 * dealt, played and then waits the same 5.8 s. In a funded PKO only that timing keeps the order
 * (tournament-room.js owesBountyTick holds a winner at the table for GG progressive events
 * only). An award held up for longer than a hand would let a moved winner bust first, be paid
 * out without the carried half, and show here as a mismatch.
 *
 * @param {{hand_no:number, table_id:string, players:string|object[], result:string|object, meta?:string|object}[]} hands in saved order
 * @param {{ entrants: number[], bounty: number }} field every entrant and the bounty each starts with
 * @returns {{ rows: [string, number, number][], kills: object[], champion: number, head: number }}
 *   rows are [busted player id or 'champion', collector id, amount paid], as the ledger records them
 */
export function recountPkoBounties(hands, { entrants, bounty }) {
  const heads = new Map(entrants.map((id) => [id, bounty]));
  const rows = [];
  const kills = [];
  for (const hand of hands) {
    for (const { busted, winners } of savedHandKnockouts(hand).filter((k) => heads.has(k.busted.id))) {
      if (!winners.length) throw new Error(`hand ${hand.hand_no} at ${hand.table_id}: nobody won the last pot of busted player ${busted.id}`);
      const head = heads.get(busted.id);
      heads.delete(busted.id);
      const cash = byPotShare(Math.ceil(head / 2), winners);
      const carry = byPotShare(Math.floor(head / 2), winners);
      winners.forEach((w, index) => {
        if (cash[index]) rows.push([String(busted.id), w.id, cash[index]]);
        heads.set(w.id, heads.get(w.id) + carry[index]);
        kills.push({ hand: hand.hand_no, victim: busted.nick, winner: w.nick, cash: cash[index], carry: carry[index] });
      });
    }
  }
  if (heads.size !== 1) throw new Error(`expected one player left, got ${JSON.stringify([...heads.keys()])}`);
  const [[champion, head]] = heads;
  return { rows: [...rows, ['champion', champion, head]], kills, champion, head };
}
