import test from 'node:test';
import assert from 'node:assert/strict';
import { transactionLabel } from '../src/lib/transactionLabel.ts';

test('both ledger spellings use the same English labels', () => {
  for (const kind of ['buyin', 'buy_in']) assert.equal(transactionLabel(kind), 'Buy-in');
  for (const kind of ['cashout', 'cash_out']) assert.equal(transactionLabel(kind), 'Cash-out');
  assert.equal(transactionLabel('daily_leaderboard'), 'Daily leaderboard');
  assert.equal(transactionLabel('withdraw'), 'Withdrawal');
  assert.equal(transactionLabel(''), 'Transaction');
});
