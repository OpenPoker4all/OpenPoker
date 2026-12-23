// Money and status clarity from the 18 December UX audit: prices on buttons, one name for the
// service credit balance, honest labels and inline input checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { membershipCharge, membershipButtonLabel, pluginToggleLabel, merchantIdHint, MERCHANT_ID_HINT } from '../src/lib/moneyClarity.ts';

const read = (file) => fs.readFileSync(new URL('../src/components/' + file, import.meta.url), 'utf8');

test('a membership charge reports the balance after it, or how much is missing', () => {
  assert.deepEqual(membershipCharge(900, 5000), { affordable: true, afterCents: 4100, shortCents: 0 });
  assert.deepEqual(membershipCharge(900, 900), { affordable: true, afterCents: 0, shortCents: 0 });
  assert.deepEqual(membershipCharge(900, 400), { affordable: false, afterCents: 400, shortCents: 500 });
  assert.deepEqual(membershipCharge(900, 0), { affordable: false, afterCents: 0, shortCents: 900 });
});

test('the membership button carries the price and the period', () => {
  assert.equal(membershipButtonLabel(false, '$9.00'), 'Activate · $9.00 for one month');
  assert.equal(membershipButtonLabel(true, '$9.00'), 'Renew · $9.00 for one month');
});

test('the club plugin checkbox label follows its state', () => {
  assert.equal(pluginToggleLabel(true), 'Enabled for this club');
  assert.equal(pluginToggleLabel(false), 'Off for this club');
});

test('the merchant ID hint appears only for a non-empty value that is not a UUID', () => {
  assert.equal(merchantIdHint(''), '');
  assert.equal(merchantIdHint('123e4567-e89b-42d3-a456-426614174000'), '');
  assert.equal(merchantIdHint('123E4567-E89B-42D3-A456-426614174000'), '');
  for (const value of ['merch_nervix_1', '123e4567', ' 123e4567-e89b-42d3-a456-426614174000', '123e4567e89b42d3a456426614174000']) assert.equal(merchantIdHint(value), MERCHANT_ID_HINT, value);
  assert.match(MERCHANT_ID_HINT, /123e4567-e89b-42d3-a456-426614174000/);
});

test('the membership button shows the same price the confirmation charges', () => {
  const billing = read('OrganizerBilling.tsx');
  assert.match(billing, /const membershipPrice = tariffs\?\.membership \|\| 900;/);
  assert.match(billing, /`Charge \$\{usd\(membershipPrice\)\} for one month of \$\{role === 'organizer' \? 'Organizer' : 'Creator'\} membership\?`/);
  assert.match(billing, /membershipButtonLabel\(account\.memberships\[role\]\.active, usd\(membershipPrice\)\)/);
  assert.match(billing, /membershipCharge\(membershipPrice, account\.balance_cents\)/);
  assert.doesNotMatch(billing, /\? 'Renew' : 'Activate'/);
});

test('fees are open by default on every view', () => {
  const billing = read('OrganizerBilling.tsx');
  assert.match(billing, /<details open><summary>Membership and game fees<\/summary>/);
  assert.doesNotMatch(billing, /open=\{view !== 'membership'\}/);
});

test('the billing page names the account balance service credits and defines it once', () => {
  const billing = read('OrganizerBilling.tsx');
  assert.match(billing, /SERVICE_CREDITS_DEFINITION/);
  assert.doesNotMatch(billing, /service credit balance<|>Credit history<|Credit billing is not active|charges <strong>\$2\.00<\/strong> in credits/);
  assert.doesNotMatch(billing, /organizer fee credit ·/);
});

test('club plugins, publisher and creator forms use the clarity helpers', () => {
  assert.match(read('ClubLibrary.tsx'), /pluginToggleLabel\(p\.visible\)/);
  assert.doesNotMatch(read('ClubLibrary.tsx'), /\/> Enabled for this club</);
  const publisher = read('MarketplacePublisher.tsx');
  assert.match(publisher, /merchantIdHint\(form\.nervixpayMerchantId\)/);
  assert.match(publisher, /aria-invalid=/);
  const creator = read('ContributorWorkspace.tsx');
  assert.ok(creator.indexOf('Before you can submit') > -1 && creator.indexOf('Before you can submit') < creator.indexOf('<form'), 'the requirements come before the form');
  assert.match(creator, /className=\{operation === 'approve' \? 'btn btn-gold btn-sm' : 'btn btn-red btn-sm'\}/);
});

test('no page builds a regular expression with the v flag, which Safari 16 and Chrome 111 reject', () => {
  // A module that throws while loading stops the whole app on those browsers, not only its own field.
  const src = new URL('../src/', import.meta.url);
  const files = fs.readdirSync(src, { recursive: true }).filter((file) => /\.tsx?$/.test(String(file)));
  assert.ok(files.length > 100, 'the client source was scanned');
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(new URL(String(file), src), 'utf8'), /new RegExp\([^\n]*,\s*['"`][a-z]*v[a-z]*['"`]\s*\)/, String(file));
  }
  assert.equal(merchantIdHint('123e4567-e89b-42d3-a456-426614174000x'), MERCHANT_ID_HINT, 'the whole value must still match');
});
