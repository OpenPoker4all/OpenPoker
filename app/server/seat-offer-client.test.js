// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeReservation } from '../src/lib/buyIn.ts';
import { offerTarget } from '../src/lib/waitlist.ts';

test('Pass releases the source queue, including group keys with embedded colons', () => {
  assert.deepEqual(offerTarget('g:holdem:50/100:2'), { queueKey: 'g:holdem:50/100:2', kind: 'group', groupKey: 'holdem:50/100:2' });
  assert.deepEqual(offerTarget('t:hu'), { queueKey: 't:hu', kind: 'table', tableId: 'hu' });
});

test('restore only my unexpired manual reservation, using its original deadline', () => {
  const seat = { seat: 3, empty: true, reserved: true, mine: true, reservedUntil: 20000 };
  assert.deepEqual(activeReservation([seat], 19000), { seat: 3, until: 20000 });
  assert.equal(activeReservation([seat], 20000), null);
  assert.equal(activeReservation([{ ...seat, mine: false }], 1000), null);
  assert.equal(activeReservation([{ ...seat, reservedUntil: undefined }], 1000), null);
  assert.equal(activeReservation([], 1000), null);
});
