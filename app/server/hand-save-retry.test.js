import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';

function seatedPlayer(id, seat) {
  return {
    id, nick: `P${id}`, avatar: '', stack: 10000, isBot: false, sittingOut: false, disconnected: false,
    inHand: true, folded: false, allIn: false, bet: 0, totalBet: 0, cards: [], acted: false,
    reveal: false, lastAction: null, winAmount: 0, seat, timeBank: 30, joinedAt: Date.now(),
    handsPlayed: 0, won: 0,
  };
}

// A Go hand whose first history write fails (the database is busy) is written again on a
// later tick. Between the two, the tournament may balance or break tables and move the
// hand's winner to another table. The retried record must still describe the hand as it
// ended, or the saved history shows chips paid in that nobody won (flip-live "Go hand lost chips").
function retriedHandAfterWinnerMoves() {
  const attempts = [];
  let storeNext = false;
  const t = new PokerTable(
    { id: 'retry', name: 'Retry', game: 'holdem', sb: 50, bb: 100, ante: 10, seats: 3, min_buyin: 100, max_buyin: 100000 },
    { onHandSave: (h) => { attempts.push(h); return storeNext ? undefined : false; } },
  );
  for (let i = 0; i < 3; i++) t.seats[i].player = seatedPlayer(i + 1, i);
  t.startHand();
  const winner = t.seats[0].player;
  t.finishByFold(t.seats[0]);
  assert.ok(t.pendingHandSave, 'a refused write is kept for retry');
  const firstAttempt = attempts[0];
  // TournamentRoom.balance(): the hand is over, so the winner is movable.
  t.seats[0].player = null;
  storeNext = true;
  assert.equal(t.saveHand(t.pendingHandSave), true);
  assert.equal(t.pendingHandSave, null);
  return { firstAttempt, retried: attempts[1], winnerId: winner.id };
}

test('a retried hand-history write keeps a winner who moved table after the hand', () => {
  const { retried, winnerId } = retriedHandAfterWinnerMoves();
  const winner = retried.players.find((p) => p.id === winnerId);
  assert.ok(winner, 'winner stays in the saved hand');
  assert.ok(winner.win > 0);
});

test('a retried hand-history write conserves chips across its players', () => {
  const { retried } = retriedHandAfterWinnerMoves();
  assert.equal(retried.players.reduce((n, p) => n + p.totalBet - p.win, 0), 0);
});

test('a retried hand-history write repeats the record of the first attempt', () => {
  const { firstAttempt, retried } = retriedHandAfterWinnerMoves();
  assert.deepEqual(retried.players, firstAttempt.players);
  assert.equal(retried.handId, firstAttempt.handId);
  assert.deepEqual(retried.meta, firstAttempt.meta);
});
