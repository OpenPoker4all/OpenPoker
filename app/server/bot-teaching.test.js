import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { callPrice, decideBotMove, moveNote, withNote } from './bot-brain.js';
import { createBotLearning, createStoredBotLearning, showdownLessons, spotKey } from './bot-learning.js';
import { PokerTable } from './table.js';
import { latestBotHand, learnedLine, moveReason, moveTitle, notesByBot } from '../src/lib/botNotes.ts';

const spot = (over = {}) => ({ equity: 0.5, call: 100, pot: 300, bb: 100, minRaise: 100, currentBet: 100, bet: 0, stack: 5000, aggression: 0.6, rnd: 0.5, aof: false, ...over });

test('a bot calls at a good price, folds at a bad one and says which', () => {
  assert.equal(callPrice(100, 300), 0.25);
  assert.equal(decideBotMove(spot({ equity: 0.4 })).reason, 'price_good');
  assert.equal(decideBotMove(spot({ equity: 0.2 })).reason, 'price_bad');
  assert.deepEqual(decideBotMove(spot({ equity: 0.2, rnd: 0.01 })), { action: 'call', amount: 0, reason: 'gamble' });
  const raise = decideBotMove(spot({ equity: 0.9 }));
  assert.equal(raise.action, 'raise');
  assert.equal(raise.reason, 'value');
  assert.ok(raise.amount >= 200);
  assert.equal(decideBotMove(spot({ equity: 0.9, stack: 150 })).action, 'allin');
});

test('with nothing to call a bot checks, bets a strong hand or admits a bluff', () => {
  const free = { call: 0, currentBet: 0 };
  assert.equal(decideBotMove(spot({ ...free })).reason, 'check');
  assert.equal(decideBotMove(spot({ ...free, equity: 0.9 })).reason, 'value');
  assert.deepEqual(decideBotMove(spot({ ...free, equity: 0.1, rnd: 0.05 })).reason, 'bluff');
  assert.equal(decideBotMove(spot({ aof: true, equity: 0.8 })).action, 'allin');
  assert.equal(decideBotMove(spot({ aof: true, equity: 0.2 })).action, 'fold');
  assert.equal(decideBotMove(spot({ aof: true, equity: 0.2, call: 0 })).action, 'check');
});

test('explanations use the numbers of the move and never mention cards', () => {
  const note = moveNote({ seat: 2, nick: 'NitWizard', street: 'river', move: { action: 'fold', reason: 'price_bad' }, equity: 0.18, learned: -0.12, call: 100, pot: 300 });
  assert.deepEqual(note, { seat: 2, nick: 'NitWizard', street: 'river', action: 'fold', reason: 'price_bad', win: 18, price: 25, learned: -12 });
  assert.equal(moveTitle(note), 'River: folded');
  assert.equal(moveReason(note), 'Estimated win chance 18%, and a call needed 25%. Too expensive to continue.');
  assert.match(learnedLine(note), /12 points lower/);
  assert.equal(learnedLine({ ...note, learned: 0 }), null);
  assert.equal(moveTitle({ ...note, action: 'raise', price: null, street: 'flop' }), 'Flop: bet');
  assert.match(moveReason({ ...note, reason: 'bluff', price: null }), /bluff/);
  assert.equal(notesByBot([note, { ...note, seat: 1 }, note]).length, 2);
  assert.equal(Array.from({ length: 60 }).reduce((all) => withNote(all, note), []).length, 40);
});

test('the last finished hand stays readable while the next one is played', () => {
  const first = latestBotHand(null, { handNo: 4, botNotes: [{ seat: 1 }] });
  assert.equal(first.handNo, 4);
  assert.equal(latestBotHand(first, { handNo: 5 }), first);
  assert.equal(latestBotHand(first, { handNo: 5, botNotes: [{ seat: 2 }] }).handNo, 5);
});

test('bots correct a hopeful estimate slowly, within limits, and only with enough hands', () => {
  const learning = createBotLearning();
  const key = spotKey({ game: 'holdem', street: 'river', opponents: 5 });
  assert.equal(key, 'holdem:river:3');
  for (let i = 0; i < 199; i += 1) learning.record(key, 0.6, i % 2);
  assert.equal(learning.correction(key), 0, 'too few hands to trust');
  for (let i = 0; i < 400; i += 1) learning.record(key, 0.6, i % 2);
  assert.ok(learning.correction(key) < -0.04 && learning.correction(key) > -0.1, `${learning.correction(key)}`);
  for (let i = 0; i < 30_000; i += 1) learning.record(key, 0.9, 0);
  assert.equal(learning.correction(key), -0.2);
  assert.ok(learning.rows()[0].samples <= 20_000.001, 'old hands fade');
  learning.record(key, Number.NaN, 1);
  learning.record(key, 2, 1);
  assert.ok(Number.isFinite(learning.correction(key)));
});

test('learning survives a restart, and a failed write is retried', () => {
  const db = new DatabaseSync(':memory:');
  const first = createStoredBotLearning(db);
  for (let i = 0; i < 500; i += 1) first.record('holdem:turn:1', 0.7, i % 2);
  assert.equal(first.flush(), 1);
  assert.equal(first.flush(), 0);
  assert.equal(createStoredBotLearning(db).correction('holdem:turn:1'), first.correction('holdem:turn:1'));
  assert.deepEqual(Object.keys(db.prepare('SELECT * FROM bot_learning').get()), ['spot', 'samples', 'expected', 'won'], 'no person, nick or card is stored');
  let fail = true;
  const saved = [];
  const flaky = createBotLearning({ save: (rows) => { if (fail) throw new Error('disk full'); saved.push(...rows); } });
  flaky.record('holdem:flop:1', 0.5, 1);
  assert.throws(() => flaky.flush());
  fail = false;
  assert.equal(flaky.flush(), 1);
  assert.equal(saved.length, 1);
});

test('only a clean showdown teaches something', () => {
  const calls = [{ seat: 0, spot: 'holdem:river:1', expected: 0.6 }, { seat: 2, spot: 'holdem:flop:2', expected: 0.4 }];
  const result = { reason: 'showdown', hands: [{ seat: 0 }, { seat: 1 }] };
  const players = [{ seat: 0, totalBet: 500, winAmount: 0 }, { seat: 1, totalBet: 500, winAmount: 1000 }, { seat: 2, totalBet: 100, winAmount: 0 }];
  assert.deepEqual(showdownLessons(calls, result, players), [{ spot: 'holdem:river:1', expected: 0.6, won: 0 }], 'a bot that folded later is not counted');
  assert.deepEqual(showdownLessons(calls, { ...result, reason: 'fold' }, players), []);
  assert.deepEqual(showdownLessons(calls, result, [{ ...players[0], totalBet: 200 }, players[1]]), [], 'side pots are left out');
});

test('a move at a price just below the estimate is never called too expensive', () => {
  const pot = 1000;
  const seen = new Set();
  for (let call = 50; call <= 1500; call += 50) {
    for (let chance = 5; chance <= 60; chance += 1) {
      for (const rnd of [0.01, 0.5]) {
        const spot = { equity: chance / 100, call, pot, bb: 100, minRaise: 100, currentBet: call, bet: 0, stack: 20000, aggression: 0.5, rnd };
        const move = decideBotMove(spot);
        if (!['price_bad', 'gamble'].includes(move.reason)) continue;
        const note = moveNote({ seat: 0, nick: 'Bot', street: 'flop', move, equity: spot.equity, learned: 0, call, pot });
        const close = note.win >= note.price;
        const text = moveReason(note);
        assert.equal(/Too expensive|Not a good price/.test(text), !close, text);
        assert.equal(/about 5 points to spare/.test(text), close, text);
        seen.add(`${move.reason}:${close}`);
      }
    }
  }
  assert.equal(seen.size, 4, 'folds and loose calls, each at a close and at a bad price');
});

/** Plays hands to the end with every seat acting as a bot does; returns the snapshots at each hand's end. */
function playHands(kinds, hands, cfg = {}) {
  const recorded = [];
  const table = new PokerTable({ id: 't', name: 'T', game: 'holdem', sb: 50, bb: 100, seats: kinds.length, min_buyin: 5000, max_buyin: 5000, rakePercent: 0, ...cfg }, {
    onEvent: () => {}, onHandSave: () => {}, botLearning: { correction: () => -0.1, record: (...row) => recorded.push(row) },
  });
  table.botIterations = 40;
  table.holdStart = true;
  kinds.forEach((isBot, i) => table.sit({ id: `p${i}`, nick: `Player${i}`, isBot }, i, 5000));
  table.holdStart = false;
  const ends = [];
  const during = [];
  for (let step = 0; step < hands * 200 && ends.length < hands; step += 1) {
    const actor = table.actor != null ? table.seatOf(table.actor) : null;
    if (actor && table.handInProgress()) { during.push(table.snapshotFor(null)); table.botAct(actor.player); continue; }
    if (table.street === 'ended' && ends.at(-1)?.handNo !== table.handNo) {
      ends.push(table.snapshotFor(null));
      for (const s of table.occupiedSeats()) s.player.stack = 5000;
    }
    table.nextHandAt = 0;
    table.maybeStart();
  }
  return { ends, during, recorded };
}

test('a table explains its bots only after the hand, and learns only when no person was dealt in', () => {
  const bots = playHands([true, true], 60);
  assert.equal(bots.ends.length, 60);
  assert.ok(bots.during.length > 0 && bots.during.every((s) => !('botNotes' in s)), 'nothing leaks while the hand is live');
  assert.ok(bots.ends.some((s) => s.botNotes?.length > 0));
  assert.ok(bots.ends.flatMap((s) => s.botNotes || []).every((n) => !('cards' in n)));
  assert.ok(bots.recorded.length > 0, 'bot-only hands are learned from');
  assert.equal(playHands([true, false], 60).recorded.length, 0, 'a hand with a person in it teaches nothing');
  assert.equal(playHands([true, true], 30, { private: 1 }).recorded.length, 0);
});
