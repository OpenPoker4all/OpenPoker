// Home hero: the monthly Chip Rush names the current month and counts down to its last day,
// instead of a fixed "November" banner that read "Ends in 0 days" all December.
import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyCampaign } from '../src/lib/heroCampaign.ts';

test('names the current month', () => {
  assert.equal(monthlyCampaign(new Date(2026, 11, 5, 20, 30)).month, 'December');
  assert.equal(monthlyCampaign(new Date(2027, 0, 1, 0, 0)).month, 'January');
});

test('counts calendar days to the last day of the month', () => {
  assert.equal(monthlyCampaign(new Date(2026, 11, 5, 20, 30)).ends, 'Ends in 26 days');
  assert.equal(monthlyCampaign(new Date(2027, 1, 1, 9, 0)).ends, 'Ends in 27 days');
});

test('the last two days read tomorrow and today', () => {
  assert.equal(monthlyCampaign(new Date(2026, 10, 29, 23, 59)).ends, 'Ends tomorrow');
  assert.equal(monthlyCampaign(new Date(2026, 10, 30, 0, 1)).ends, 'Ends today');
});
