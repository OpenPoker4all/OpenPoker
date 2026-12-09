// Re-entry at the table: a player who busts while late registration is open in a re-entry event
// is offered a new entry on the spot (GG asks right after the bust).
import test from 'node:test';
import assert from 'node:assert/strict';
import { reentryOffer, reentryInviteWaived } from './reentry-offer.js';
import { reentryPromptText } from '../src/lib/reentry.ts';

const base = { reentryMax: 2, lateRegOpen: true, entriesUsed: 1, buyin: 1000, fee: 100, payout: 0 };

test('a bust during late registration offers the next entry', () => {
  assert.deepEqual(reentryOffer(base), { entry: 2, maxEntries: 3, buyin: 1000, fee: 100 });
});

test('unlimited re-entry has no entry cap', () => {
  assert.deepEqual(reentryOffer({ ...base, reentryMax: -1, entriesUsed: 7 }), { entry: 8, maxEntries: null, buyin: 1000, fee: 100 });
});

test('no offer for a freezeout, after late registration, once entries run out, or for a paid finish', () => {
  assert.equal(reentryOffer({ ...base, reentryMax: 0 }), null);
  assert.equal(reentryOffer({ ...base, lateRegOpen: false }), null);
  assert.equal(reentryOffer({ ...base, entriesUsed: 3 }), null);
  assert.equal(reentryOffer({ ...base, payout: 500 }), null);
});

test('a player already in a private event re-enters without the invite again', () => {
  assert.equal(reentryInviteWaived({ enteredBefore: true, reentryMax: 2 }), true);
  assert.equal(reentryInviteWaived({ enteredBefore: true, reentryMax: 0 }), false);
  assert.equal(reentryInviteWaived({ enteredBefore: false, reentryMax: 2 }), false);
});

test('the prompt names the entry and the price in the event wallet', () => {
  const money = (cents) => '$' + (cents / 100).toFixed(2);
  assert.deepEqual(reentryPromptText({ entry: 2, maxEntries: 3, buyin: 1000, fee: 100 }, 'play_money', money),
    { entryLine: 'Entry 2 of 3', price: '1,000 + 100 chips' });
  assert.deepEqual(reentryPromptText({ entry: 8, maxEntries: null, buyin: 1000, fee: 0 }, 'cash', money),
    { entryLine: 'Entry 8', price: '$10.00' });
});
