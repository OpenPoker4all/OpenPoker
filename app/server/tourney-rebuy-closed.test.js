// GG tells the table when the rebuy period ends. The corner Rebuy button only disappeared, so a
// player who busted next was knocked out without having been told rebuys had closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rebuyClosedNotice, rebuyPeriodKey } from '../src/lib/tourney-reloads.ts';

test('the notice shows once, when an open rebuy period closes', () => {
  assert.deepEqual(rebuyClosedNotice({ wasOpen: true, isOpen: false, finished: false }), {
    title: 'Rebuy period is over',
    body: 'Rebuys are closed for the rest of the tournament.',
  });
});

test('no notice while rebuys stay open, on first sight of a closed period, or after the end', () => {
  assert.equal(rebuyClosedNotice({ wasOpen: true, isOpen: true, finished: false }), null);
  assert.equal(rebuyClosedNotice({ wasOpen: undefined, isOpen: false, finished: false }), null, 'joining after it closed');
  assert.equal(rebuyClosedNotice({ wasOpen: false, isOpen: false, finished: false }), null);
  assert.equal(rebuyClosedNotice({ wasOpen: true, isOpen: false, finished: true }), null, 'the tournament is over');
});

test('the last state seen is kept per player and tournament, so a table move keeps the notice', () => {
  assert.equal(rebuyPeriodKey(7, 't1'), 'ggpoker.rebuyOpen:7:t1');
  assert.notEqual(rebuyPeriodKey(7, 't1'), rebuyPeriodKey(8, 't1'));
});
