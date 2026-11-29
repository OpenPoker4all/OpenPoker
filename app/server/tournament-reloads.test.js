import test from 'node:test';
import assert from 'node:assert/strict';
import { reloadRules, reloadOffer } from './tournament-reloads.js';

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
