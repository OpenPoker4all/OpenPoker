// The bounty plaque on each seat in a knockout tournament (GG shows each player's current bounty
// on top of their avatar).
import test from 'node:test';
import assert from 'node:assert/strict';
import { seatBountyLabel as label } from '../src/lib/seatBounty.ts';

const money = (cents) => 'USD ' + (cents / 100).toFixed(2);
const seatBountyLabel = (seat, wallet) => label(seat, wallet, money);

test('a seat shows its current bounty only when it has one', () => {
  assert.equal(seatBountyLabel({ bounty: 1500 }, 'play_money'), '1,500');
  assert.equal(seatBountyLabel({ bounty: 250 }, 'play_money'), '250');
  assert.equal(seatBountyLabel({ bounty: 0 }, 'play_money'), null);
  assert.equal(seatBountyLabel({}, 'play_money'), null);
  assert.equal(seatBountyLabel({ bounty: Number.NaN }, 'play_money'), null);
});

test('an empty seat shows nothing', () => {
  assert.equal(seatBountyLabel({ empty: true, bounty: 500 }, 'play_money'), null);
});

test('cash wallets show the bounty as money', () => {
  assert.equal(seatBountyLabel({ bounty: 12550 }, 'cash'), 'USD 125.50');
});

import { pkoSeatKnockout, hudModeLabel, hudBounty } from '../src/lib/seatBounty.ts';

test('a progressive knockout is shown on the winner seat, with the cash half as the gain', () => {
  const evt = { type: 'bounty', winnerId: 7, amount: 62, bountyAdd: 63, playChips: true };
  assert.deepEqual(pkoSeatKnockout(evt, 'play_money', money), { winnerId: 7, cashLabel: '62', bountyAdd: 63, cash: 62, knockouts: [''] });
  assert.deepEqual(pkoSeatKnockout({ ...evt, playChips: false }, 'cash', money), { winnerId: 7, cashLabel: 'USD 0.62', bountyAdd: 63, cash: 62, knockouts: [''] });
});

test('Mystery and fixed bounties keep their own reveal', () => {
  assert.equal(pkoSeatKnockout({ type: 'bounty', winnerId: 7, amount: 500, bountyAdd: 0 }, 'play_money', money), null);
  assert.equal(pkoSeatKnockout({ type: 'bounty', winnerId: 7, amount: 500, bountyAdd: 50, mystery: true }, 'play_money', money), null);
  assert.equal(pkoSeatKnockout({ type: 'bounty', amount: 500, bountyAdd: 50 }, 'play_money', money), null);
});

test('the HUD names a progressive knockout PKO and shows the hero their own bounty', () => {
  const pko = { mode: 'BOUNTY', bounty: 500, progressiveBounty: true };
  assert.equal(hudModeLabel(pko), 'PKO');
  assert.equal(hudModeLabel({ ...pko, bountyVariant: 'ocean_ko' }), 'OCEAN KO');
  assert.equal(hudModeLabel({ mode: 'BOUNTY', bounty: 500 }), 'BOUNTY');
  assert.equal(hudModeLabel({ mode: 'SHORT_DECK' }), 'SHORT DECK');
  assert.equal(hudModeLabel({}), 'NLH');
  assert.deepEqual(hudBounty(pko, 812), { label: 'My bounty', value: 812 });
  assert.deepEqual(hudBounty(pko, undefined), { label: 'Bounty', value: 500 });
  assert.deepEqual(hudBounty({ mode: 'BOUNTY', bounty: 500 }, 812), { label: 'Bounty', value: 500 });
  assert.equal(hudBounty({ mode: 'NLH' }, 0), null);
});

test('simultaneous knockouts show all the cash and the count at the winning seat', () => {
  let gain;
  for (const nick of ['Ana','Bo','Cy','Di']) {
    gain = pkoSeatKnockout({ winnerId: 7, amount: 250, bountyAdd: 250, bustedNick: nick }, 'play_money', money, gain);
  }
  assert.equal(gain.cashLabel, '1,000');
  assert.deepEqual(gain.knockouts, ['Ana','Bo','Cy','Di']);
  const other = pkoSeatKnockout({ winnerId: 8, amount: 90, bountyAdd: 91 }, 'cash', money, gain);
  assert.equal(other.cashLabel, 'USD 0.90');
  assert.equal(other.knockouts.length, 1);
});
