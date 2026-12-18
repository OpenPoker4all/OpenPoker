// Club, Creator and Admin polish from the 18 December UX audit.
// Browsers compile `pattern` attributes with the `v` flag, so every pattern must be valid there.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MERCHANT_ID_PATTERN, PLUGIN_ID_PATTERN, freeToTryListing } from '../src/lib/contributorRules.ts';
import { tableRakeLabel } from '../src/lib/tableRake.ts';

const SRC = path.join(import.meta.dirname, '../src');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');
const whole = (pattern) => new RegExp(`^(?:${pattern})$`, 'v');

test('plugin ID pattern compiles under the v flag and matches the server rule', () => {
  const browser = whole(PLUGIN_ID_PATTERN);
  for (const id of ['rake-lab', 'abc', 'flip2-go']) assert.ok(browser.test(id), id);
  for (const id of ['Rake', 'ab', '9lives', 'rake_lab']) assert.ok(!browser.test(id), id);
  assert.match(read('components/ContributorWorkspace.tsx'), /pattern=\{PLUGIN_ID_PATTERN\}/);
});

test('merchant ID field asks for the UUID that admin activation later requires', () => {
  const browser = whole(MERCHANT_ID_PATTERN);
  assert.ok(browser.test('123e4567-e89b-42d3-a456-426614174000'));
  assert.ok(browser.test('123E4567-E89B-42D3-A456-426614174000'));
  for (const id of ['merch_nervix_1', 'not-a-uuid', '123e4567e89b42d3a456426614174000']) assert.ok(!browser.test(id), id);
  assert.match(read('components/MarketplacePublisher.tsx'), /pattern=\{MERCHANT_ID_PATTERN\}/);
});

test('review buttons read Approve and Reject, not raw action names', () => {
  const src = read('components/ContributorWorkspace.tsx');
  assert.doesNotMatch(src, />\{operation\}</);
  assert.match(src, /'Approve'/);
  assert.match(src, /'Reject'/);
});

test('admin creator failures never reuse the success title', () => {
  assert.doesNotMatch(read('components/AdminCreators.tsx'), /kind: 'error', title: label\b/);
});

test('Club dialog shows request errors inside the dialog, not behind it', () => {
  const src = read('pages/Organizers.tsx');
  assert.match(src, /\{!selected && error && <div className="org-alert org-error"/);
  const dialog = src.slice(src.indexOf('role="dialog"'));
  assert.match(dialog, /<div ref=\{dialogAlert\}>\{error && <div className="org-alert org-error" role="alert">/);
  assert.match(src, /dialogAlert\.current\?\.scrollIntoView\(\{ block: 'nearest' \}\)/);
});

test('open-source listings priced by quote read as free in Play Money', () => {
  assert.equal(freeToTryListing({ pricing: 'quote', delivery: 'open_source_extension' }), true);
  assert.equal(freeToTryListing({ pricing: 'quote', delivery: 'hosted_service' }), false);
  assert.equal(freeToTryListing({ pricing: 'one_time', delivery: 'open_source_extension' }), false);
  const api = read('lib/marketplace-api.ts');
  assert.match(api, /freeToTryListing\(product\)\) return 'Free in Play Money'/);
  assert.match(read('pages/Marketplace.tsx'), /Paid use by quote/);
});

test('Club casino tables never show an empty rake', () => {
  assert.equal(tableRakeLabel(6, 5, 300), '6-max · 5% rake, cap 300');
  assert.equal(tableRakeLabel(6, 5, 0), '6-max · 5% rake');
  assert.equal(tableRakeLabel(9, 0, 0), '9-max · No rake');
  assert.equal(tableRakeLabel(3, undefined, undefined), '3-max');
  assert.match(read('pages/ClubCasinoSite.tsx'), /tableRakeLabel\(t\.seats, t\.rake_percent, t\.rake_cap\)/);
});

test('registration toast drops the dollar sign from tournament names', () => {
  assert.match(read('pages/Tournaments.tsx'), /title: 'Registered', body: `\$\{playName\(t\.name\)\}/);
});

test('the phone account page shows the role guide before Sign out', () => {
  const hub = read('components/mobile/MobileAccountHub.tsx');
  const guide = hub.indexOf('<ProfileRoleGuide'), signOut = hub.indexOf('ma-signout');
  assert.ok(guide >= 0 && signOut >= 0, 'the role guide and Sign out are both on the page');
  assert.ok(guide < signOut);
});
