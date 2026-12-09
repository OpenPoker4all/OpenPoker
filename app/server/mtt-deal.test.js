import test from 'node:test';
import assert from 'node:assert/strict';
import { createMttDeal, mttDealAward, mttDealSnapshot, toggleMttDealOptIn, respondMttDeal } from './mtt-deal.js';

const finalists = [
  { id: 1, nick: 'Alice', stack: 50_000 },
  { id: 2, nick: 'Bob', stack: 30_000 },
  { id: 3, nick: 'Cara', stack: 20_000 },
];
const prizes = [5000, 3000, 2000];

test('MTT deal requires unanimous opt-in, computes ICM splits, and locks on unanimous accept', () => {
  let deal = createMttDeal({ mode: 'STANDARD' });
  assert.equal(mttDealSnapshot(deal, finalists).eligible, true);

  let r = toggleMttDealOptIn(deal, { playerId: 1, optIn: true, alivePlayers: finalists, remainingPrizes: prizes });
  assert.equal(r.ok, true);
  deal = r.deal;
  assert.equal(deal.phase, 'idle');

  r = toggleMttDealOptIn(deal, { playerId: 2, optIn: true, alivePlayers: finalists, remainingPrizes: prizes });
  deal = r.deal;
  assert.equal(deal.phase, 'idle');

  r = toggleMttDealOptIn(deal, { playerId: 3, optIn: true, alivePlayers: finalists, remainingPrizes: prizes });
  deal = r.deal;
  assert.equal(deal.phase, 'proposing');
  assert.equal(deal.splits.reduce((s, x) => s + x.amount, 0), 10_000);

  // Two accept, one declines -> cancels immediately and resumes
  r = respondMttDeal(deal, { playerId: 1, accept: true, alivePlayers: finalists });
  deal = r.deal;
  r = respondMttDeal(deal, { playerId: 2, accept: false, alivePlayers: finalists });
  assert.equal(r.declined, true);
  deal = r.deal;
  assert.equal(deal.phase, 'idle');
  assert.equal(deal.optIns.length, 0);

  // Re-propose and accept unanimously
  for (const id of [1, 2, 3]) {
    deal = toggleMttDealOptIn(deal, { playerId: id, optIn: true, alivePlayers: finalists, remainingPrizes: prizes }).deal;
  }
  assert.equal(deal.phase, 'proposing');
  for (const id of [1, 2, 3]) {
    r = respondMttDeal(deal, { playerId: id, accept: true, alivePlayers: finalists, now: 12345 });
    deal = r.deal;
  }
  assert.equal(r.accepted, true);
  assert.equal(deal.phase, 'accepted');
  assert.equal(deal.completed.awards.reduce((s, x) => s + x.amount, 0), 10_000);
  assert.equal(mttDealSnapshot(deal, finalists).dealMade, true);
});

test('MTT deal is disallowed in Battle Royale, Spin & Gold, and Satellites', () => {
  assert.equal(createMttDeal({ mysteryBattle: true }).allowed, false);
  assert.equal(createMttDeal({ game: 'spingold' }).allowed, false);
  assert.equal(createMttDeal({ mode: 'SATELLITE' }).allowed, false);
});

test('an accepted deal award replaces the ladder only for the players it covers', () => {
  const deal = { completed: { awards: [{ id: 1, amount: 3600 }, { id: 2, amount: 0 }] } };
  assert.equal(mttDealAward(deal, 1), 3600);
  assert.equal(mttDealAward(deal, 2), 0, 'an agreed zero is still the agreed amount');
  assert.equal(mttDealAward(deal, 3), undefined, 'a player busted before the deal keeps the ladder');
  for (const none of [null, undefined, {}, { completed: null }, createMttDeal({})]) assert.equal(mttDealAward(none, 1), undefined);
});
