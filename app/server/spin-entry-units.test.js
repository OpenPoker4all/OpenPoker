import test from 'node:test';
import assert from 'node:assert/strict';
import { canInsureSpin, spinChips, spinTableChips } from '../src/lib/spinEntry.ts';
import { playMoneyUnits } from '../src/lib/walletTotals.ts';

test('Spin entry labels use the same Play Money units as wallet deltas', () => {
  assert.equal(spinChips(5000), '50 Play Money');
  assert.equal(spinChips(10000), '100 Play Money');
  assert.equal(spinChips(5000 * 2), '100 Play Money');
  assert.equal(spinChips(10000 * 2), '200 Play Money');
  assert.equal(playMoneyUnits(600000) - playMoneyUnits(590000), 100);
  assert.equal(playMoneyUnits(600000) - playMoneyUnits(580000), 200);
});

test('insurance eligibility stays limited to legacy Play Money Spins', () => {
  const spin = { game: 'spingold', seats: 3, min_buyin: 5000, max_buyin: 5000 };
  assert.equal(canInsureSpin(spin), true);
  assert.equal(canInsureSpin({ ...spin, chip_economy: true }), false);
});

test('Spin prize summaries use compact Play Money with no dollar symbol', () => {
  assert.equal(spinChips(500000000, true), '5M Play Money');
  assert.equal(spinChips(150000, true), '1.5K Play Money');
  assert.equal(spinChips(15000), '150 Play Money');
  assert.equal(spinChips(20000), '200 Play Money');
});

test('Spin chip labels preserve legacy fractional amounts without currency symbols', () => {
  assert.equal(spinTableChips(10), '0.1');
  assert.equal(spinTableChips(5050), '50.5');
  assert.equal(spinTableChips(1), '0.01');
  assert.equal(spinTableChips(null), '0');
});
