// The add-on break: GG asks every player with chips straight away whether to take the add-on,
// showing the chips, their big blinds, the fee and the time left in the break. Only a small
// corner pill offered it, labelled "Add-On +1,500 (1,100 chips)", which mixed chips and price.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addonAnswerKey, addonPillLabel, addonPillOpen, addonPromptText, shouldOfferAddon } from '../src/lib/tourney-reloads.ts';

const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const base = { chips: 1500, bb: 20, cost: 1000, fee: 100, breakLeftMs: 90_000 };

test('the prompt names the chips, their big blinds, the fee and the time left in the break', () => {
  assert.deepEqual(addonPromptText(base, 'PLAY', money), {
    addLine: 'Add 1,500 chips (75 BB) to your stack before play resumes.',
    fee: '1,100 Play Money', chips: '1,500', timeLeft: '1:30',
  });
});

test('a USD fee uses the money format; an unknown currency shows no prompt', () => {
  assert.equal(addonPromptText(base, 'USD', money).fee, '$11.00');
  assert.equal(addonPromptText(base, undefined, money), null);
});

test('a GG add-on with no separate cost is priced by its fee alone', () => {
  assert.equal(addonPromptText({ ...base, cost: 0, fee: 1100 }, 'PLAY', money).fee, '1,100 Play Money');
});

test('the time left rounds up to whole seconds and never goes below zero', () => {
  assert.equal(addonPromptText({ ...base, breakLeftMs: 61_200 }, 'PLAY', money).timeLeft, '1:02');
  assert.equal(addonPromptText({ ...base, breakLeftMs: -5 }, 'PLAY', money).timeLeft, '0:00');
});

const offer = { addonOpen: true, addonTaken: false, stack: 980, breakUntil: 10_000, now: 1000, answered: false };

test('the prompt is offered once per break to a player with chips who has not taken it', () => {
  assert.equal(shouldOfferAddon(offer), true);
  assert.equal(shouldOfferAddon({ ...offer, addonOpen: false }), false, 'only while the add-on is open');
  assert.equal(shouldOfferAddon({ ...offer, addonTaken: true }), false, 'one add-on per player');
  assert.equal(shouldOfferAddon({ ...offer, stack: 0 }), false, 'the add-on is for players with chips');
  assert.equal(shouldOfferAddon({ ...offer, answered: true }), false, 'already answered for this break');
  assert.equal(shouldOfferAddon({ ...offer, breakUntil: null }), false, 'no break, no prompt');
  assert.equal(shouldOfferAddon({ ...offer, now: 10_000 }), false, 'the break is over');
});

test('the answer is kept per player, tournament and break', () => {
  assert.equal(addonAnswerKey(7, 't1', 10_000), 'ggpoker.addonAnswered:7:t1:10000');
  assert.notEqual(addonAnswerKey(7, 't1', 10_000), addonAnswerKey(7, 't1', 20_000));
});

test('the corner pill keeps the chips and the fee apart, in the charged currency', () => {
  assert.equal(addonPillLabel(1500, 1100, 'PLAY', money), 'Add-on 1,500 chips · Fee 1,100 Play Money');
  assert.equal(addonPillLabel(1500, 1100, 'USD', money), 'Add-on 1,500 chips · Fee $11.00');
  assert.equal(addonPillLabel(1500, 1100, null, money), null);
});

test('the corner pill is offered only while the server would sell the add-on', () => {
  const pill = { addonOpen: true, addonTaken: false, chips: 1500, stack: 980, breakUntil: 10_000, now: 1000 };
  assert.equal(addonPillOpen(pill), true, 'also after the prompt was declined');
  assert.equal(addonPillOpen({ ...pill, now: 10_000 }), false, 'the break is over');
  assert.equal(addonPillOpen({ ...pill, breakUntil: null }), false, 'no known break');
  assert.equal(addonPillOpen({ ...pill, stack: 0 }), false, 'no chips left');
  assert.equal(addonPillOpen({ ...pill, addonTaken: true }), false, 'already taken');
});
