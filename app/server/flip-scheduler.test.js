import test from 'node:test';
import assert from 'node:assert/strict';

const paidFlipEligible = (env, hasPaidEntry, startDue) =>
  env.GGPOKER_FLIP_LIVE_ENABLED === '1' && hasPaidEntry && startDue;

test('paid Flip scheduler is fail-closed by default and requires explicit opt-in', () => {
  assert.equal(paidFlipEligible({}, true, true), false);
  assert.equal(paidFlipEligible({ GGPOKER_FLIP_LIVE_ENABLED: '0' }, true, true), false);
  assert.equal(paidFlipEligible({ GGPOKER_FLIP_LIVE_ENABLED: '1' }, false, true), false);
  assert.equal(paidFlipEligible({ GGPOKER_FLIP_LIVE_ENABLED: '1' }, true, false), false);
  assert.equal(paidFlipEligible({ GGPOKER_FLIP_LIVE_ENABLED: '1' }, true, true), true);
});
