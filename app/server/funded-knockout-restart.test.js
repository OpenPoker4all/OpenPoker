// SPDX-License-Identifier: AGPL-3.0-only
// A bounty event that settles in its own ledger pays a knockout from the pot that decided it,
// and that pot lives only in memory. A server stopped hard between the knockout hand and its
// post-hand tick must still pay the knockout to the players who won it: the room saves who won
// and what each took from the pot, and the restored table settles from that.
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';
import { bountyLedger } from './funded-bounties.js';

const EVENT = { id: 'pko', mode: 'BOUNTY', buyin: 100, bounty: 50 };
const card = (text) => ({ r: text[0], s: text[1], v: '23456789TJQKA'.indexOf(text[0]) + 2 });
/** What a room snapshot does to the list: it is written as JSON and read back. */
const throughSnapshot = (value) => JSON.parse(JSON.stringify(value));

/** A PKO table wired to a real bounty ledger; `ledger` and `payments` can be shared to stand for the same database. */
function fundedTable(seats, { ledger = bountyLedger(new DatabaseSync(':memory:')), payments = [], tournament = {} } = {}) {
  const pay = (id, amount, source) => { payments.push([source, id, amount]); };
  const table = new PokerTable({ id: 'pko-1', name: 'PKO', game: 'holdem', sb: 10, bb: 20, seats: 6, min_buyin: 1, max_buyin: 100_000, rakePercent: 0,
    tournament: { baseSb: 10, baseBb: 20, level: 1, levelStartedAt: Date.now(), blindEvery: 10, mode: 'BOUNTY', bounty: 50, managed: true,
      bountyStakeOf: (id) => ledger.stake(EVENT, id),
      settleBounty: (busted, winners, phase) => ledger.knockout(EVENT, busted, winners, phase, pay), ...tournament } });
  table.hooks = {};
  table.emit = () => {};
  table.botAct = () => {};
  table.holdStart = true;
  seats.forEach(([id, stack], seat) => {
    ledger.enter(EVENT, id);
    table.sit({ id, nick: `P${id}` }, seat, stack);
  });
  const heads = () => Object.fromEntries(seats.map(([id]) => [id, ledger.head(EVENT, id)]));
  return { table, ledger, payments, pay, heads };
}

/** Player 3 is out; players 1 and 2 covered the all-in and took 900 and 300 from the pot that decided it. */
function sharedKnockout(options) {
  const game = fundedTable([[1, 2000], [2, 1000], [3, 0]], options);
  game.table.seatOf(3).player.totalBet = 400;
  game.table.bountyPots = [{ eligible: [1, 2, 3], winners: [
    { id: 1, nick: 'P1', invested: 400, amount: 900 },
    { id: 2, nick: 'P2', invested: 400, amount: 300 },
  ] }];
  return game;
}

/** The table as a room restores it after a hard stop: no pots, only the list the room saved. */
function afterHardStop(game, saved) {
  game.table.bountyPots = [];
  game.table.restoreKnockouts(throughSnapshot(saved));
  return game;
}

test('a table that settles in its own ledger lists a pending knockout with what each winner took from the pot', () => {
  const { table } = sharedKnockout();
  // The stake is the busted player's bounty money in the ledger: it grows with every re-entry,
  // so it tells which of the player's entries this knockout was won from.
  assert.deepEqual(table.pendingKnockouts(), [{ id: 3, winners: [1, 2], amounts: [900, 300], stake: 50 }]);
});

test('a knockout restored with its pot shares is settled in the ledger exactly as in an uninterrupted hand', () => {
  const uninterrupted = sharedKnockout();
  uninterrupted.table.payBounty(uninterrupted.table.seatOf(3).player, 2);

  const saved = sharedKnockout().table.pendingKnockouts();
  const restored = afterHardStop(sharedKnockout(), saved);
  restored.table.payBounty(restored.table.seatOf(3).player, 2);

  // Half of the 50 head in cash and half onto the winners' heads, both split 900 to 300.
  assert.deepEqual(uninterrupted.payments, [['3', 1, 19], ['3', 2, 6]]);
  assert.deepEqual(uninterrupted.heads(), { 1: 69, 2: 56, 3: 0 });
  assert.deepEqual(restored.payments, uninterrupted.payments);
  assert.deepEqual(restored.heads(), uninterrupted.heads());
});

test('a second save before the tick keeps a restored knockout and its pot shares', () => {
  const saved = sharedKnockout().table.pendingKnockouts();
  const restored = afterHardStop(sharedKnockout(), saved);
  assert.deepEqual(restored.table.pendingKnockouts(), saved);
});

test('a restored knockout that the ledger has already paid is not paid again', () => {
  // The award was written, then the server stopped before the room was saved again: the saved
  // room still lists the knockout, and the ledger already holds it.
  const first = sharedKnockout();
  const saved = first.table.pendingKnockouts();
  first.table.payBounty(first.table.seatOf(3).player, 2);
  const paidOnce = [...first.payments];
  const headsOnce = first.heads();

  const restored = afterHardStop(sharedKnockout({ ledger: first.ledger, payments: first.payments }), saved);
  restored.table.payBounty(restored.table.seatOf(3).player, 2);

  assert.deepEqual(first.payments, paidOnce);
  assert.deepEqual(first.heads(), headsOnce);
});

test('a knockout saved for an earlier entry is not settled again once the player has bought back in', () => {
  // Paid, then the player re-entered, then the server stopped before the room was saved again:
  // the saved room still lists the old knockout, and the ledger holds the player's new entry.
  const first = sharedKnockout();
  const saved = first.table.pendingKnockouts();
  first.table.payBounty(first.table.seatOf(3).player, 2);
  first.ledger.enter(EVENT, 3, 2);
  const paidOnce = [...first.payments];
  const headsAfterReentry = first.heads();
  assert.equal(headsAfterReentry[3], 50, 'the new entry has its own head');

  const restored = afterHardStop(sharedKnockout({ ledger: first.ledger, payments: first.payments }), saved);
  restored.table.payBounty(restored.table.seatOf(3).player, 2);

  assert.deepEqual(first.payments, paidOnce, 'the new entry is not knocked out by the old hand');
  assert.deepEqual(first.heads(), headsAfterReentry);
});

test('a settled knockout is no longer kept by the table', () => {
  const saved = sharedKnockout().table.pendingKnockouts();
  const restored = afterHardStop(sharedKnockout(), saved);
  restored.table.payBounty(restored.table.seatOf(3).player, 2);
  assert.equal(restored.table.restoredKnockouts.has(3), false);
});

for (const [why, knockout] of [
  ['no pot shares', { id: 3, winners: [1, 2] }],
  ['fewer pot shares than winners', { id: 3, winners: [1, 2], amounts: [900] }],
  ['a pot share that is not a whole number of chips', { id: 3, winners: [1, 2], amounts: [900, 'x'] }],
  ['the stake of another entry', { id: 3, winners: [1, 2], amounts: [900, 300], stake: 100 }],
]) {
  test(`a saved knockout with ${why} is left for the champion, as before`, () => {
    const restored = afterHardStop(sharedKnockout(), [knockout]);
    restored.table.payBounty(restored.table.seatOf(3).player, 2);
    assert.deepEqual(restored.payments, []);
    assert.deepEqual(restored.heads(), { 1: 50, 2: 50, 3: 50 });
    restored.ledger.finish(EVENT, 1, restored.pay);
    assert.deepEqual(restored.payments, [['champion', 1, 150]]);
  });
}

test('a hand played to a knockout, then a hard stop before its tick: the restored table pays the knockout', () => {
  // Level 2 with a big-blind ante. Player 13 is all-in for 60 and loses the side pot to player 11;
  // the big blind, player 9, wins the main pot and stays in.
  const game = fundedTable([[11, 600], [13, 60], [9, 75]], { tournament: { level: 2, anteMode: 'big-blind' } });
  const { table } = game;
  table.holdStart = false;
  table.button = -1;
  table.nextHandAt = 0;
  table.startHand();
  const hole = { 9: ['Ah', 'Ad'], 11: ['Qh', 'Qd'], 13: ['Jh', 'Td'] };
  for (const [id, cards] of Object.entries(hole)) table.seatOf(Number(id)).player.cards = cards.map(card);
  table.deck = ['Kd', '9c', '7h', '3d', '2s'].map(card).toReversed();
  for (const [id, action] of [[11, 'allin'], [13, 'call'], [9, 'call']]) assert.equal(table.act(id, action).ok, true, `${id} ${action}`);
  table.roomPaused = () => true; // no next deal in this test
  assert.equal(table.seatOf(13).player.stack, 0);

  const saved = table.pendingKnockouts();
  assert.deepEqual(saved.map((knockout) => [knockout.id, knockout.winners]), [[13, [11]]]);
  afterHardStop(game, saved);
  table.tick(table.nextHandAt + 1);

  assert.deepEqual(game.payments, [['13', 11, 25]], 'the knockout is paid to the player who won it');
  assert.deepEqual(game.heads(), { 11: 75, 13: 0, 9: 50 });
  game.ledger.finish(EVENT, 11, game.pay);
  assert.deepEqual(game.payments, [['13', 11, 25], ['champion', 11, 125]]);
});
