// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('club visitors see membership options before chip controls and a matching-amount warning', () => {
  const page = readFileSync(new URL('../src/pages/Organizers.tsx', import.meta.url), 'utf8');
  const join = page.indexOf('className="org-join"');
  assert.ok(join >= 0 && join < page.indexOf('<OrganizerFunding'));
  assert.ok(join < page.indexOf('<OrganizerCashOut'));
  assert.ok(page.includes('Request to join for free'));
  assert.ok(page.includes('matching decimal'));
  // A free Club folds the verified membership away and shows it only when checkout can open.
  assert.ok(page.includes('selected.verifiedMembershipAvailable && <details className="org-optional">'));
  // A paid Club says entry is closed instead of offering a checkout that cannot open.
  const closed = page.indexOf('!selected.paidEntryAvailable ?');
  assert.ok(closed > 0 && closed < page.indexOf('Continue to verified'));
  // A declined player reads only the Organizer's answer, not that entry is closed as well.
  assert.ok(page.includes("selected.membershipStatus === 'rejected' ? null : !selected.paidEntryAvailable ?"));
});

test('checkout preserves verification retry and redirects only after server settlement', () => {
  const page = readFileSync(new URL('../src/pages/Organizers.tsx', import.meta.url), 'utf8');
  assert.ok(page.includes('Retry verification'));
  assert.ok(page.includes('event.source !=='));
  const check = page.indexOf('await organizersApi.order(order.id)');
  const settled = page.indexOf("receipt.status === 'settled'", check);
  assert.ok(check > 0 && settled > check);
  assert.ok(page.indexOf("navigate('/promotions?receipt='", settled) > settled);
  assert.ok(page.indexOf("navigate('/organizers?club='", settled) > settled);
});
