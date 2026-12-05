import test from 'node:test';
import assert from 'node:assert/strict';
import { progressivePayout, integerBounty } from './progressive-bounty.js';

test('progressive payout keeps whole chips and splits cash/carry independently', () => {
  assert.deepEqual(progressivePayout(101, 2), {
    amount: 101, cashAmount: 50, carryAmount: 51, cashShares: [25, 25], bountyAdds: [26, 25],
  });
});

test('progressive payout handles a one-chip bounty without creating chips', () => {
  const p = progressivePayout(1, 3);
  assert.equal(p.cashAmount + p.carryAmount, 1);
  assert.equal(p.cashShares.reduce((a, b) => a + b, 0), 0);
  assert.equal(p.bountyAdds.reduce((a, b) => a + b, 0), 1);
});

test('invalid bounty values fall back safely', () => {
  assert.equal(integerBounty('12'), 12);
  assert.equal(integerBounty(1.5), 0);
  assert.equal(integerBounty(-1, 7), 7);
});
