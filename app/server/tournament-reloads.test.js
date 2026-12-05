import test from 'node:test';
import assert from 'node:assert/strict';
import { reloadRules, reloadOffer, usesGgReloadControls } from './tournament-reloads.js';

test('freezeout defaults and bounded or unlimited reloads', () => {
  assert.equal(reloadRules({}).reentry_max, 0);
  assert.equal(reloadRules({reentry_max:'unlimited'}).reentry_max, -1);
  for (const rules of [{reentry_max:-2}, {rebuy_max:1}, {addon_fee:10}, {addon_chips:0.5}])
    assert.throws(() => reloadRules(rules));
});

test('stack, level, and purchase limits apply independently', () => {
  const t = {buyin:100, starting_stack:500, rebuy_max:2, rebuy_until_level:2, addon_chips:800, addon_fee:90};
  for (const stack of [0,500]) assert.deepEqual(reloadOffer(t,'rebuy',2,stack,1,false), {price:100,chips:500});
  for (const args of [[2,501,0],[3,0,0],[1,10,2]]) assert.equal(reloadOffer(t,'rebuy',...args,false), null);
  assert.equal(reloadOffer(t,'addon',3,800,0,false), null);
  assert.deepEqual(reloadOffer(t,'addon',3,800,0,true), {price:90,chips:800});
  assert.equal(reloadOffer(t,'addon',3,800,1,true), null);
});

test('only GG-curve events buy reloads through the HTTP tournament controls', () => {
  assert.equal(usesGgReloadControls({payout_curve:'gg', addon_chips:20000, addon_cost:500}), true);
  for (const t of [{payout_curve:'standard', addon_chips:800}, {addon_chips:800, addon_fee:90}, null, undefined])
    assert.equal(usesGgReloadControls(t), false);
});

// Codex audit of PR #222: the table must know which route sells the reload, in which currency,
// at the price the route charges, and only while the break that sells it is still running.
import { addonPurchasable, reloadDescriptor } from './tournament-reloads.js';
import { ggTournamentDescriptorPatch } from './gg-tournament-catalog.js';

test('GG events reload through the tournament routes, other formats through the table socket', () => {
  const play = () => true; const usd = () => false;
  assert.deepEqual(reloadDescriptor({ payout_curve: 'gg' }, play), { reloadVia: 'tournament', reloadCurrency: 'PLAY' });
  assert.deepEqual(reloadDescriptor({ payout_curve: 'gg' }, usd), { reloadVia: 'tournament', reloadCurrency: 'USD' });
  assert.equal(reloadDescriptor({ payout_curve: 'classic' }, play).reloadVia, 'socket');
});

test('a GG add-on is not sold once its break has ended, even before the sweep closes it', () => {
  const t = { payoutCurve: 'gg', addonOpen: true, activeBreak: { endAt: 10_000 } };
  assert.equal(addonPurchasable(t, 9_999), true);
  assert.equal(addonPurchasable(t, 10_000), false);
  assert.equal(addonPurchasable({ ...t, addonOpen: false }, 5_000), false);
  assert.equal(addonPurchasable({ payoutCurve: 'gg', addonOpen: true }, 5_000), true, 'no break end known: the open flag decides');
});

test('the quoted add-on price keeps an explicit zero cost, as the purchase does', () => {
  const patch = ggTournamentDescriptorPatch({ buyin: 1000, addon_chips: 1500, addon_cost: 0, addon_fee: 1100 });
  assert.equal(patch.addonCost, 0);
  assert.equal(patch.addonCost + patch.addonFee, 1100);
});
