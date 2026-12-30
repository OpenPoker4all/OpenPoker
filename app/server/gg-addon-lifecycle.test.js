// A GG event sells its add-on in the synchronized break only. Older formats keep their own
// one-off 60-second add-on break.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addonPurchasable, reloadOffer, usesLegacyAddonBreak } from './tournament-reloads.js';

const NOW = 1_000_000;
const phoenix = (extra = {}) => ({ payoutCurve: 'gg', addon_chips: 5000, addon_fee: 50, rebuy_until_level: 6, level: 7, ...extra });
const legacy = (extra = {}) => ({ addon_chips: 5000, addon_fee: 50, rebuy_until_level: 6, level: 7, ...extra });

test('a GG event never opens the one-off add-on break of older formats', () => {
  assert.equal(usesLegacyAddonBreak(phoenix()), false, 'level 7 outside the synchronized break opens nothing');
  assert.equal(usesLegacyAddonBreak(legacy()), true);
  assert.equal(usesLegacyAddonBreak(legacy({ level: 6 })), false, 'not before the rebuy period is over');
  assert.equal(usesLegacyAddonBreak(legacy({ addon_chips: 0 })), false);
});

test('a GG add-on can be bought only while its synchronized offer is open', () => {
  assert.equal(addonPurchasable(phoenix(), NOW), false);
  assert.equal(addonPurchasable(phoenix({ addonBreakUntil: NOW + 60_000 }), NOW), false, 'a leftover legacy timer sells nothing');
  assert.equal(addonPurchasable(phoenix({ addonOpen: true }), NOW), true);
});

test('an older format sells its add-on during its own add-on break', () => {
  assert.equal(addonPurchasable(legacy(), NOW), false);
  assert.equal(addonPurchasable(legacy({ addonBreakUntil: NOW + 60_000 }), NOW), true);
  assert.equal(addonPurchasable(legacy({ addonBreakUntil: NOW - 1 }), NOW), false);
});

test('legacy add-on offer keeps its socket price and chip count', () => {
  const offer = reloadOffer({ addon_chips: 600, addon_fee: 50, rebuy_until_level: 6, starting_stack: 1000 }, 'addon', 7, 1000, 0, true);
  assert.deepEqual(offer, { chips: 600, price: 50 });
  assert.equal(reloadOffer({ addon_chips: 600, addon_fee: 50, rebuy_until_level: 6, starting_stack: 1000 }, 'addon', 7, 1000, 1, true), null);
});
