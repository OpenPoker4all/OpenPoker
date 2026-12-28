// SPDX-License-Identifier: AGPL-3.0-only
// A stored hand replays to exactly what the table recorded, for hands the real table deals.
import test from 'node:test';
import assert from 'node:assert/strict';
import './test-helpers.js'; // First: it gives db.js a data folder of its own.
import { replayHand } from '../src/lib/handReplay.ts';
import { staffHand } from './admin-staff.js';
import { PokerTable } from './table.js';

const HANDS = 60;
const STACKS = [10_000, 3_000, 700, 150, 25_000, 90];

function randomFrom(seed) {
  let state = seed;
  return () => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return state / 2_147_483_648; };
}
const player = (id, seat, stack) => ({
  id, nick: `P${id}`, avatar: '', stack, isBot: false, sittingOut: false, disconnected: false, inHand: true, folded: false, allIn: false, bet: 0, totalBet: 0,
  cards: [], acted: false, reveal: false, lastAction: null, winAmount: 0, seat, timeBank: 30, joinedAt: Date.now(), handsPlayed: 0, won: 0,
});

/** One hand played out with random actions: `{ hand, starts }`. */
function playHand(cfg, seats, seed, tournament) {
  const random = randomFrom(seed);
  let saved = null;
  const table = new PokerTable({ id: 'replay', name: 'Replay', game: 'holdem', sb: 50, bb: 100, seats: 6, min_buyin: 100, max_buyin: 1e6, rakePercent: 5, ...cfg }, { onHandSave: (hand) => { saved = structuredClone(hand); } });
  if (tournament) table.tournament = tournament;
  const starts = {};
  for (let i = 0; i < seats; i += 1) {
    const stack = STACKS[Math.floor(random() * STACKS.length)];
    table.seats[i].player = player(i + 1, i, stack);
    starts[`P${i + 1}`] = stack;
  }
  table.button = Math.floor(random() * seats);
  table.startHand();
  let bets = null;
  for (let turn = 0; turn < 300 && !saved; turn += 1) {
    if (table.straddleRound) { const id = [...table.straddleRound.asked][0]; if (random() < 0.4 || !table.decideStraddle(id, 'yes').ok) table.decideStraddle(id, 'no'); continue; }
    if (table.runRound) { for (const p of table.humans()) if (table.runRound) table.decideRuns(p.id, 2); continue; }
    const id = table.actor;
    if (id === null) { table.tick(Date.now() + turn * 60_000); continue; }
    bets ??= Object.fromEntries(table.seats.filter((s) => s.player).map((s) => [s.player.nick, s.player.bet])); // What the table shows before the first action.
    const dice = random();
    const target = table.currentBet + Math.max(table.minRaise, Math.floor(random() * 900));
    const done = (dice < 0.15 && table.act(id, 'fold').ok) || (dice > 0.9 && table.act(id, 'allin').ok) || (dice > 0.6 && table.act(id, 'raise', target).ok)
      || table.act(id, 'check').ok || table.act(id, 'call').ok || table.act(id, 'fold').ok;
    assert.ok(done, 'the table accepts one of the actions');
  }
  return { hand: saved, starts, bets };
}

const TABLES = [
  ['a cash table', {}, 6], ['two players', {}, 2], ['antes', { ante: 10 }, 5], ['one ante from the big blind', { ante: 100, anteMode: 'bb' }, 5],
  ['a bomb pot', { bomb_pot: 1, ante: 100 }, 4], ['straddles', { straddle: 1 }, 5], ['Omaha', { game: 'omaha' }, 4], ['a tournament', { ante: 100 }, 6, { anteMode: 'big-blind', name: 'T' }],
  ['a tournament where everyone pays the ante', { ante: 20 }, 6, { anteMode: 'per-player', name: 'T' }],
];

for (const [name, cfg, seats, tournament] of TABLES) {
  test(`${name}: every step keeps the chips, and the hand adds up`, () => {
    let finished = 0;
    for (let seed = 1; seed <= HANDS; seed += 1) {
      const { hand, starts, bets } = playHand(cfg, seats, seed * 7919, tournament);
      if (!hand) continue;
      finished += 1;
      const { steps, checks, repeatedCards } = replayHand(hand);
      const where = `seed ${seed}: ${JSON.stringify({ hand, steps: steps.map((s) => [s.kind, s.nick, s.action, s.amount, s.pot]) })}`;
      assert.deepEqual(checks, { cards: true, bets: true, payout: true, actions: true }, where);
      assert.deepEqual(repeatedCards, []);
      const chips = Object.values(starts).reduce((total, stack) => total + stack, 0);
      for (const step of steps.slice(0, -1)) assert.equal(step.pot + step.seats.reduce((total, seat) => total + seat.stack, 0), chips, `${step.kind} ${step.nick} ${where}`);
      if (bets && !cfg.bomb_pot) assert.deepEqual(Object.fromEntries(steps[0].seats.map((seat) => [seat.nick, seat.bet])), bets, where);
      // The same hand as it was stored before the posts were recorded: never a false alarm.
      const { posts: _posts, ...meta } = hand.meta;
      const old = replayHand({ ...hand, meta });
      assert.ok(Object.values(old.checks).every((ok) => ok !== false), where);
      if (bets && !cfg.bomb_pot && !cfg.straddle) assert.deepEqual(Object.fromEntries(old.steps[0].seats.map((seat) => [seat.nick, seat.bet])), bets, where);
      for (const seat of steps.at(-1).seats) assert.equal(seat.stack, hand.players.find((p) => p.nick === seat.nick).stack);
      assert.ok(steps.every((step) => step.seats.every((seat) => seat.stack >= 0 && seat.bet >= 0)), where);
      assert.equal(steps.at(-1).pot, hand.pot, where);
    }
    assert.ok(finished > HANDS * 0.8, `only ${finished} hands finished`);
  });
}

const base = () => playHand({}, 3, 42).hand;

test('a card dealt twice is found and named', () => {
  const hand = base();
  hand.players[1].cards[0] = hand.players[0].cards[0];
  const { checks, repeatedCards } = replayHand(hand);
  assert.equal(checks.cards, false);
  assert.deepEqual(repeatedCards, [hand.players[0].cards[0]]);
});

test('chips that appear from nowhere are found', () => {
  const paid = base();
  paid.players.find((p) => p.win > 0).win += 5;
  assert.equal(replayHand(paid).checks.payout, false);
  const bet = base();
  assert.equal(replayHand({ ...bet, pot: bet.pot + 1 }).checks.bets, false);
});

test('a record without someone who left the table is not called wrong', () => {
  const hand = base();
  const gone = { nick: 'Gone', action: 'fold', street: 'preflop' };
  const { checks } = replayHand({ ...hand, pot: hand.pot + 100, actions: [gone, ...hand.actions] });
  assert.deepEqual([checks.bets, checks.payout, checks.actions], [null, null, null]);
});

test('chips a player never bet are noticed, and an old record says it cannot tell', () => {
  const hand = base();
  const [player] = hand.players, winner = hand.players.find((p) => p.win > 0);
  player.totalBet += 50; hand.pot += 50; winner.win += 50; winner.stack += 50;
  assert.equal(replayHand(hand).checks.actions, false);
  const { posts: _posts, ...meta } = hand.meta;
  assert.notEqual(replayHand({ ...hand, meta }).checks.actions, true);
});

test('the copy for support staff gets no verdict and no made-up steps', () => {
  const hand = staffHand({ ...base(), hand_id: 'x', board: 'As Kd 2c' });
  const { checks, steps, isReplayable } = replayHand(hand);
  assert.deepEqual([checks, steps.length, isReplayable], [{ cards: null, bets: null, payout: null, actions: null }, 1, false]);
});

test('a flip stage shows how it ended, with the cards that were kept', () => {
  const { steps, checks, isReplayable } = replayHand({ players: [{ id: 7, stack: 300, inHand: true }], board: 'As Kd 2c 7h 8h', pot: 300, result: { boards: [['As'], ['As']] },
    actions: [{ id: 7, action: 'discard', card: 'Qs' }], meta: { stage: 'flip', settledSeats: [{ id: 7, kept: ['2d', '3d'] }] } });
  assert.deepEqual([steps[0].seats[0].nick, steps[0].seats[0].cards, checks.cards, isReplayable], ['#7', ['2d', '3d'], null, false]);
});

test('boards run several times share only the cards the table says they share', () => {
  const run = (shared, boards) => replayHand({ players: [{ nick: 'A', totalBet: 1, cards: ['2d', '3d'] }], board: boards[0], result: { boards, shared } });
  assert.deepEqual(run(3, [['As', 'Kd', '2c', '7h', '8h'], ['As', 'Kd', '2c', '7h', '9s']]).repeatedCards, ['7h']);
  assert.equal(run(3, [['As', 'Kd', '2c', '7h', '8h'], ['As', 'Kd', '2c', '6h', '9s']]).checks.cards, true);
  assert.equal(run(0, [['As', 'Kd', '2c', '7h', '8h'], ['As', 'Kd', '2c', '7h', '8h']]).checks.cards, false);
});

test('a jackpot paid into a stack is not part of the bets', () => {
  const hand = base(), before = replayHand(hand).steps[0].seats;
  const [player] = hand.players;
  player.stack += 5000;
  const { steps, checks } = replayHand({ ...hand, result: { ...hand.result, badBeat: { shares: [{ id: player.id, amount: 5000, departed: false }] } } });
  assert.deepEqual(steps[0].seats, before);
  assert.equal(steps.at(-1).seats.find((seat) => seat.id === player.id).jackpot, 5000);
  assert.deepEqual(checks, { cards: true, bets: true, payout: true, actions: true });
});

test('an old hand without actions, blinds or players still opens', () => {
  assert.equal(replayHand({}).steps.at(-1).kind, 'result');
  assert.deepEqual(replayHand({ players: [{ nick: 'A', stack: 5 }], board: 'As Kd 2c', actions: null, meta: null, result: null }).board, ['As', 'Kd', '2c']);
});
