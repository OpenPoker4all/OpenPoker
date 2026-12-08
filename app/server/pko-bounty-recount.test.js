import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { PokerTable } from './table.js';
import { bountyLedger } from './funded-bounties.js';
import { bestHoldem, compareScores, makeDeck } from './poker.js';
import { recountPkoBounties, savedHandKnockouts } from './pko-bounty-recount.js';

const C = (s) => ({ r: s[0], s: s[1], v: '23456789TJQKA'.indexOf(s[0]) + 2 });
const BOUNTY = 50;
const EVENT = { id: 'pko', mode: 'BOUNTY', buyin: 100, bounty: BOUNTY };
// No pair, straight or flush for the hole cards the fixed hands below use.
const BOARD = ['Kd', '9c', '7h', '3d', '2s'].map(C);
const BEST = ['Ah', 'Ad'], MIDDLE = ['Qh', 'Qd'], WORST = ['Jh', 'Td'];

/** A saved hand as the hands table holds it (index.js onHandSave). */
const asRow = (hand) => ({ hand_no: hand.handNo, table_id: hand.tableId, players: JSON.stringify(hand.players),
  result: JSON.stringify(hand.result), meta: JSON.stringify(hand.meta) });
/** The same hand without its note of who posted the big blind ante: the ante then reads as a bet. */
const anteAsBet = (row) => ({ ...row, meta: JSON.stringify({ ...JSON.parse(row.meta), bbAnte: undefined }) });

/** A funded PKO's bounty ledger on a fresh database; `rows` are what it paid: [busted or 'champion', collector, amount]. */
function fundedPko(entrants) {
  const ledger = bountyLedger(new DatabaseSync(':memory:'));
  const rows = [];
  const pay = (id, amount, source) => { rows.push([source, id, amount]); };
  for (const id of entrants) ledger.enter(EVENT, id);
  return { rows, head: (id) => ledger.head(EVENT, id),
    settleBounty: (busted, winners, phase) => ledger.knockout(EVENT, busted, winners, phase, pay),
    finish: (champion) => ledger.finish(EVENT, champion, pay) };
}

const pkoTable = ({ id = 'pko-1', seats, settleBounty, saved }) => {
  const table = new PokerTable({ id, name: 'PKO', game: 'holdem', sb: 10, bb: 20, seats, min_buyin: 1, max_buyin: 100_000, rakePercent: 0,
    tournament: { baseSb: 10, baseBb: 20, level: 2, levelStartedAt: Date.now(), blindEvery: 10, anteMode: 'big-blind',
      mode: 'BOUNTY', bounty: BOUNTY, managed: true, settleBounty } });
  table.hooks = { onHandSave: (hand) => { saved.push(asRow(structuredClone(hand))); } };
  table.emit = () => {};
  table.botAct = () => {};
  return table;
};

/**
 * The hand of CI run 48099519062, dealt and played by the table itself. Level 2 (13/25, ante 25),
 * three-handed: 11 on the button with 600, 13 in the small blind with 60, 9 in the big blind
 * with 75. The big blind posts 25 and the 25 ante, so only 50 of its 75 is a bet. All three get
 * their chips in: 9 holds the best hand and wins the main pot (three bets of 50 and the ante),
 * 11 beats 13 for the side pot (the 10 each that 9 could not match), and 13 is out.
 * Returns the table after the showdown, before its post-hand tick.
 */
function shortBigBlindHand(settleBounty) {
  const saved = [];
  const table = pkoTable({ seats: 3, settleBounty, saved });
  table.nextHandAt = Number.MAX_SAFE_INTEGER; // no deal until all three sit
  [[11, 600], [13, 60], [9, 75]].forEach(([id, stack], seat) => table.sit({ id, nick: `P${id}` }, seat, stack));
  table.button = -1;
  table.nextHandAt = 0;
  table.startHand();
  const cards = { 9: BEST, 11: MIDDLE, 13: WORST };
  for (const [id, hole] of Object.entries(cards)) table.seatOf(Number(id)).player.cards = hole.map(C);
  table.deck = BOARD.toReversed(); // dealt from the end
  for (const [id, action] of [[11, 'allin'], [13, 'call'], [9, 'call']]) assert.equal(table.act(id, action).ok, true);
  assert.equal(table.street, 'ended');
  table.roomPaused = () => true; // one hand only
  return { table, saved };
}

const tick = (table) => table.tick(table.nextHandAt + 1);

test('a short big blind who wins the main pot does not collect a bounty decided in the side pot', () => {
  const pko = fundedPko([9, 11, 13]);
  const { table, saved } = shortBigBlindHand(pko.settleBounty);
  tick(table);
  const [hand] = saved;
  assert.deepEqual(JSON.parse(hand.meta).bbAnte, { id: 9, amount: 25 });
  assert.deepEqual(JSON.parse(hand.players).map((p) => [p.id, p.totalBet, p.stack]), [[11, 60, 560], [13, 60, 0], [9, 75, 175]]);
  assert.deepEqual(JSON.parse(hand.result).winners.map((w) => [w.id, w.amount, w.potIndex]), [[9, 175, 0], [11, 20, 1]]);
  // 13 was all-in for 60 and 9 matched only 50 of it: 11 took 13's last chips.
  assert.deepEqual(pko.rows, [['13', 11, 25]]);
  assert.deepEqual([9, 11, 13].map(pko.head), [50, 75, 0]);
  assert.deepEqual(savedHandKnockouts(hand).map((k) => [k.busted.id, k.winners.map((w) => w.id)]), [[13, [11]]]);
  // Read as a bet, the ante puts 9 level with the others in one pot, and 9 won that pot: the
  // collector the audit expected when it failed.
  assert.deepEqual(savedHandKnockouts(anteAsBet(hand)).map((k) => [k.busted.id, k.winners.map((w) => w.id)]), [[13, [9]]]);
});

test('a knockout winner moved to another table before the award is written still collects', () => {
  const pko = fundedPko([9, 11, 13]);
  const { table } = shortBigBlindHand(pko.settleBounty);
  // The hand is over, so the room may balance 11 away during the post-hand delay.
  table.stand(11);
  tick(table);
  assert.deepEqual(pko.rows, [['13', 11, 25]]);
  assert.equal(pko.head(11), 75);
});

/** A heads-up hand on its own table where `loser` is all-in, covered, and out. */
function headsUpKnockout({ winner, loser, handNo, settleBounty }) {
  const saved = [];
  const table = pkoTable({ id: `pko-${winner}`, seats: 2, settleBounty, saved });
  table.button = 0;
  [[winner, BEST, 500], [loser, WORST, 0]].forEach(([id, hole, stack], seat) => {
    table.seats[seat].player = { id, nick: `P${id}`, seat, stack, totalBet: 400, bet: 0, inHand: true, folded: false,
      cards: hole.map(C), winAmount: 0, allIn: stack === 0, isBot: false };
  });
  table.board = BOARD;
  table.pot = 800;
  table.handNo = handNo; table.street = 'river'; table.lastAggressor = null;
  table.roomPaused = () => true;
  table.doShowdown();
  tick(table);
  return saved[0];
}

test('the ledger of CI run 48099519062 follows from that one hand', () => {
  // Server tests job 147594641059, play-holdem-pko-live.test.js:113: what the server paid and
  // what the audit expected, as [busted or 'champion', collector, amount].
  const paid = [['10', 9, 56], ['11', 10, 38], ['13', 11, 25], ['4', 5, 25], ['6', 9, 25], ['7', 10, 25], ['8', 5, 25], ['9', 5, 66], ['champion', 5, 165]];
  const expectedThen = [['10', 9, 50], ['11', 10, 25], ['13', 9, 25], ['4', 5, 25], ['6', 9, 25], ['7', 10, 25], ['8', 5, 25], ['9', 5, 75], ['champion', 5, 175]];
  const entrants = [4, 5, 6, 7, 8, 9, 10, 11, 13];
  const pko = fundedPko(entrants);
  const knockout = (winner, loser, handNo) => headsUpKnockout({ winner, loser, handNo, settleBounty: pko.settleBounty });
  const early = [[9, 6], [10, 7], [5, 4], [5, 8]].map(([winner, loser], i) => knockout(winner, loser, i + 1));
  const { table, saved } = shortBigBlindHand(pko.settleBounty);
  tick(table);
  const late = [[10, 11], [9, 10], [5, 9]].map(([winner, loser], i) => knockout(winner, loser, i + 6));
  pko.finish(5);
  const hands = [...early, ...saved, ...late];
  assert.deepEqual(pko.rows.toSorted(), paid);
  assert.deepEqual(recountPkoBounties(hands, { entrants, bounty: BOUNTY }).rows.toSorted(), paid);
  assert.deepEqual(recountPkoBounties(hands.map(anteAsBet), { entrants, bounty: BOUNTY }).rows.toSorted(), expectedThen);
});

test('knockouts on two tables pay the same whichever table settles first', () => {
  // Hands in flight at the same time share no player, so their awards cannot depend on order.
  const settledIn = (order) => {
    const pko = fundedPko([1, 2, 3, 4]);
    for (const [winner, loser] of order) pko.settleBounty(loser, [{ id: winner, nick: `P${winner}`, amount: 800 }], {});
    return { rows: pko.rows.toSorted(), heads: [1, 2, 3, 4].map(pko.head) };
  };
  assert.deepEqual(settledIn([[1, 2], [3, 4]]), settledIn([[3, 4], [1, 2]]));
  assert.deepEqual(settledIn([[1, 2], [3, 4]]), { rows: [['2', 1, 25], ['4', 3, 25]], heads: [75, 0, 75, 0] });
});

/** Seeded all-in shapes: three to six players, side pots, folded chips, a big blind ante on most. */
function* allInShapes(count, seed) {
  let state = seed;
  const random = () => { // mulberry32
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (low, high) => low + Math.floor(random() * (high - low + 1));
  for (let made = 0; made < count;) {
    const deck = makeDeck();
    for (let i = deck.length - 1; i > 0; i--) { const j = int(0, i); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    const board = deck.splice(0, 5);
    const top = int(4, 40) * 5;
    const players = Array.from({ length: int(3, 6) }, (_, i) => {
      const kind = random() < 0.2 ? 'fold' : random() < 0.6 ? 'allin' : 'cover';
      const wager = kind === 'cover' || random() < 0.25 ? top : int(1, top / 5) * 5;
      return { id: i + 1, kind, wager, cards: deck.splice(0, 2), stack: kind === 'allin' ? 0 : int(1, 50) * 10 };
    });
    if (players.filter((p) => p.kind !== 'fold').length < 2) continue;
    made++;
    yield { players, board, ante: random() < 0.6 ? { id: int(1, players.length), amount: int(1, 8) * 5 } : null };
  }
}

/** Runs a shape's showdown and post-hand tick on a table; returns who the table says collects, and the saved hand. */
function settleShape({ players, board, ante }) {
  const collected = new Map();
  const saved = [];
  const table = pkoTable({ seats: players.length, saved,
    settleBounty: (busted, winners) => { collected.set(busted, winners.filter((w) => w.amount > 0).map((w) => w.id).sort()); return []; } });
  table.button = 0;
  players.forEach((p, seat) => {
    table.seats[seat].player = { id: p.id, nick: `P${p.id}`, seat, stack: p.stack, totalBet: p.wager + (ante?.id === p.id ? ante.amount : 0), bet: 0,
      inHand: true, folded: p.kind === 'fold', cards: p.cards, winAmount: 0, allIn: p.kind === 'allin', isBot: false };
  });
  table.board = board;
  table.pot = table.seats.reduce((sum, seat) => sum + seat.player.totalBet, 0);
  table.bbAnte = ante ? { ...ante } : null;
  table.handBlinds = { sb: 13, bb: 25, ante: ante ? 25 : 0 }; // an ante level, so the saved hand notes who posted it
  table.handNo = 1; table.street = 'river'; table.lastAggressor = null;
  table.roomPaused = () => true;
  table.doShowdown();
  tick(table);
  return { collected, hand: saved[0] };
}

/**
 * The rule read straight from the cards and the bets, with no pots: a busted player's bounty goes
 * to the best hand(s) among the live players who matched that player's whole bet. An ante is not a bet.
 */
function collectorsByRule({ players, board }, hand) {
  const score = (p) => bestHoldem(p.cards, board).score;
  const endedWith = new Map(JSON.parse(hand.players).map((p) => [p.id, p.stack]));
  const collectors = new Map();
  for (const busted of players.filter((p) => p.kind === 'allin' && endedWith.get(p.id) === 0)) {
    const covering = players.filter((p) => p.id !== busted.id && p.kind !== 'fold' && p.wager >= busted.wager);
    if (!covering.length) continue;
    const best = covering.reduce((a, p) => (compareScores(score(p), score(a)) > 0 ? p : a));
    collectors.set(busted.id, covering.filter((p) => compareScores(score(p), score(best)) === 0).map((p) => p.id).sort());
  }
  return collectors;
}

test('the table and the recount name the rule\'s collector on 2,000 seeded all-in shapes', (t) => {
  const sorted = (map) => [...map].sort(([a], [b]) => a - b);
  const recounted = (hand) => new Map(savedHandKnockouts(hand).map((k) => [k.busted.id, k.winners.filter((w) => w.amount > 0).map((w) => w.id).sort()]));
  let knockouts = 0, anteChangesCollector = 0;
  for (const shape of allInShapes(2000, 20261209)) {
    const { collected, hand } = settleShape(shape);
    const rule = sorted(collectorsByRule(shape, hand));
    const context = JSON.stringify({ players: shape.players.map((p) => [p.id, p.kind, p.wager]), ante: shape.ante });
    assert.deepEqual(sorted(collected), rule, `table: ${context}`);
    assert.deepEqual(sorted(recounted(hand)), rule, `recount: ${context}`);
    knockouts += rule.length;
    if (JSON.stringify(sorted(recounted(anteAsBet(hand)))) !== JSON.stringify(rule)) anteChangesCollector++;
  }
  // The shapes do reach knockouts, and some of them turn on the ante not being a bet.
  t.diagnostic(`${knockouts} knockouts; in ${anteChangesCollector} shapes the collector changes if the ante is read as a bet`);
  assert.ok(knockouts > 2000, `knockouts: ${knockouts}`);
  assert.ok(anteChangesCollector > 10, `ante-sensitive shapes: ${anteChangesCollector}`);
});
