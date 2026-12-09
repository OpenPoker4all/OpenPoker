// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';

const STACK = 10_000;

/** A two-handed tournament table that deals nothing by itself. */
function tableWith(tournament) {
  const table = new PokerTable({ id: 'owes-knockout', name: 'Owes knockout', game: 'holdem', sb: 50, bb: 100, ante: 0,
    seats: 6, min_buyin: STACK, max_buyin: STACK, tournament: { baseSb: 50, baseBb: 100, startingStack: STACK, ...tournament },
    tournamentId: 'owes-knockout' });
  table.holdStart = true;
  table.sit({ id: 1, nick: 'Winner' }, 0, STACK);
  table.sit({ id: 2, nick: 'Loser' }, 1, STACK);
  return table;
}

/** The hand is over: player 2 lost everything to player 1 and the post-hand tick is still to come. */
function bust(table, now = Date.now()) {
  table.seatOf(1).player.stack = 2 * STACK;
  table.seatOf(2).player.stack = 0;
  table.seatOf(2).player.totalBet = STACK;
  table.bountyPots = [{ eligible: [1, 2], winners: [{ id: 1, nick: 'Winner', invested: STACK, amount: 2 * STACK }] }];
  table.nextHandAt = now + 5000;
  return table;
}

const pko = (rules = {}) => ({ mode: 'BOUNTY', bounty: 50, ...rules });

test('a busted player owes their knockout from the end of the hand until the post-hand tick', () => {
  const settled = [];
  const table = tableWith(pko({ settleBounty: (victim, winners) => { settled.push([victim, winners.map((w) => w.id)]); return []; } }));
  assert.equal(table.owesKnockout(2), false, 'nobody is out before a hand has busted them');
  bust(table);
  assert.equal(table.owesKnockout(2), true);
  assert.equal(table.owesKnockout(1), false, 'the winner owes nothing');
  assert.equal(table.owesKnockout(99), false, 'a player who is not seated owes nothing');
  table.tick(table.nextHandAt);
  assert.deepEqual(settled, [[2, [1]]], 'the tick paid the knockout');
  assert.equal(table.owesKnockout(2), false, 'the tick cleared the seat');
});

test('chips on the way in mean the player is not out and owes no knockout', () => {
  for (const pending of [{ pendingChips: STACK }, { reserveStacks: 1 }]) {
    const table = bust(tableWith(pko()));
    Object.assign(table.seatOf(2).player, pending);
    assert.equal(table.owesKnockout(2), false, JSON.stringify(pending));
  }
});

test('a table that pays no bounties owes no knockout', () => {
  assert.equal(bust(tableWith({ mode: 'STANDARD' })).owesKnockout(2), false, 'not a bounty event');
  assert.equal(bust(tableWith(pko({ bounty: 0 }))).owesKnockout(2), false, 'a bounty event without a bounty');
});

test('an all-in player in a running hand owes no knockout yet', () => {
  const table = bust(tableWith(pko()));
  table.street = 'river';
  assert.equal(table.owesKnockout(2), false);
});

test('a busted player who declined the rebuy is settled by the next tick, with no offer held open for them', () => {
  const rebuyEvent = (settled) => {
    const table = bust(tableWith(pko({ rebuy_max: 1, rebuy_until_level: 6,
      settleBounty: (victim, winners) => { settled.push([victim, winners.map((w) => w.id)]); return []; } })));
    table.hooks.mayRebuy = (_table, player) => player.id === 2;
    return table;
  };
  const offered = [];
  const waiting = rebuyEvent(offered);
  const due = waiting.nextHandAt;
  waiting.tick(due);
  assert.deepEqual(offered, [], 'a busted player who may rebuy is offered it first');
  assert.ok(waiting.nextHandAt > due, 'and the offer holds the table');

  const settled = [];
  const table = rebuyEvent(settled);
  table.declineRebuy(2);
  table.tick(table.nextHandAt);
  assert.deepEqual(settled, [[2, [1]]], 'the knockout is paid without waiting for an offer');
  assert.ok(!table.seatOf(2), 'and the seat is cleared');
  assert.doesNotThrow(() => table.declineRebuy(2), 'a player who is no longer seated is ignored');
});

test('a player who declined does not keep the table waiting once the other busted player has reloaded', () => {
  const table = tableWith(pko({ rebuy_max: 1, rebuy_until_level: 6 }));
  table.sit({ id: 3, nick: 'Reloader' }, 2, STACK);
  bust(table);
  table.seatOf(3).player.stack = 0;
  table.hooks.mayRebuy = () => true;
  table.declineRebuy(2);
  const due = table.nextHandAt;
  table.tick(due);
  const offerEnds = table.nextHandAt;
  assert.ok(offerEnds > due, 'the player who stayed is offered the rebuy');
  assert.ok(!table.seatOf(2).player.rebuyPrompted, 'the player who left is not');
  table.seatOf(3).player.stack = STACK;
  table.clearRebuyHold(3);
  assert.ok(table.nextHandAt < offerEnds, 'the reload ends the wait: nobody else is deciding');
});

test('a reload after declining brings the offer back for a later bust', () => {
  const table = bust(tableWith(pko({ rebuy_max: 2, rebuy_until_level: 6 })));
  table.hooks.mayRebuy = (_table, player) => player.id === 2;
  table.declineRebuy(2);
  // The player came back in time and reloaded after all.
  table.seatOf(2).player.stack = STACK;
  table.clearRebuyHold(2);
  bust(table);
  const due = table.nextHandAt;
  table.tick(due);
  assert.ok(table.nextHandAt > due, 'the next bust is offered the rebuy again');
});

test('a Mystery bounty table owes the knockout as well', () => {
  assert.equal(bust(tableWith({ mode: 'MYSTERY', bounty: 50 })).owesKnockout(2), true);
});
