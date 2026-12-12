import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const component = readFileSync(new URL('../src/components/ContributorWorkspace.tsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/lib/contributor-api.ts', import.meta.url), 'utf8');
const studio = readFileSync(new URL('../src/components/CreatorStudioOverview.tsx', import.meta.url), 'utf8');
const organizer = readFileSync(new URL('../src/components/OrganizerSuperAdminBanner.tsx', import.meta.url), 'utf8');

test('published contribution offers require explicit one-time USD confirmation and integer cents', () => {
  assert.match(api, /'offer'/);
  assert.match(api, /priceCents\?: number/);
  assert.match(component, /action: 'offer'/);
  assert.match(component, /function offerCents/);
  assert.match(component, /Number\.isSafeInteger\(cents\)/);
  assert.match(component, /one-time USD offer assigned to the publisher recorded on this submission/i);
  assert.match(component, /does not promise a sale or earnings/i);
});

test('creator and organizer copy separates eligibility, registration, publication and commercial outcomes', () => {
  assert.match(component, /plugin registration must be included in the running release/i);
  assert.match(component, /None guarantees a sale or earnings/);
  assert.match(studio, /do not automatically publish a plugin or create a paid offer/);
  assert.match(studio, /approval, sales, and earnings are not guaranteed/i);
  assert.match(organizer, /Marketplace plugins are not automatically purchased or unlocked/);
  assert.doesNotMatch(organizer, /unlocks all Marketplace plugins/i);
});
