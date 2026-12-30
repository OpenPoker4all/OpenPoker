// SPDX-License-Identifier: AGPL-3.0-only
// The page a visitor reads before running a club: open without an account, in their language, and with
// amounts that only ever come from the server that charges them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { isPublicPath, marketplaceAuthDestination } from '../src/lib/entryRoute.ts';
import { creditEntryName } from '../src/lib/creditEntryNames.ts';

const src = new URL('../src/', import.meta.url);
const read = (file) => readFileSync(new URL(file, src), 'utf8');
const json = (file) => JSON.parse(read(file));
const offer = read('components/OrganizerOffer.tsx');

test('a signed-out visitor can read the offer, and signing in brings them back to it', () => {
  assert.equal(isPublicPath(null, '/organiser'), true);
  assert.equal(isPublicPath(null, '/contributor'), false);
  assert.equal(marketplaceAuthDestination('/login?returnTo=organiser'), '/organiser');
  assert.match(read('pages/PlatformWorkspace.tsx'), /\(!user \|\| user\.is_guest\) && kind === 'organiser' \? <OrganizerOffer \/>/);
});

test('the offer quotes no amount of its own and hides prices that are not charged', () => {
  assert.doesNotMatch(offer, /\$\d/);
  assert.match(offer, /config\?\.mode === 'enforce' \? config\.tariffs : null/);
});

test('the offer, the entry choice and the results are translated into every app language', () => {
  const shared = ['i18n-dict.json', 'i18n-dict-screens.json', 'i18n-dict-clubs.json', 'i18n-dict-onboarding.json'].map((file) => json(`lib/${file}`));
  const texts = [...offer.matchAll(/<(?:h1|h2|p|li|small|span|th|button|b)\b[^<>{}]*>([^<>{}]+)</g)].map((match) => match[1].replace(/&amp;/g, '&').trim()).filter(Boolean);
  assert.ok(texts.length >= 30, `only ${texts.length} texts found`);
  const lobby = read('pages/Lobby.tsx'), billing = read('components/OrganizerBilling.tsx');
  for (const text of ['How do players enter?', 'Members and invited players register without chips or tickets.', 'Entry with club chips']) { assert.ok(lobby.includes(text)); texts.push(text); }
  for (const text of ['Final standings', 'in service credits, once your payment is checked']) { assert.ok(billing.includes(text)); texts.push(text); }
  texts.push('Invite players', '{n} days free, no payment needed.', '{n} of {n} free weeks left', 'each from {n} players', 'Example: a tournament that starts with {n} players costs',
    'Create my club', 'Create an account and activate your membership.', 'Create an account and start your free week.');
  const files = readdirSync(new URL('lib/i18n-play/', src));
  assert.equal(files.length, 29);
  for (const file of files) {
    const lang = file.replace('.json', ''), own = { ...json(`lib/i18n-play/${file}`), ...json(`lib/i18n-roles/${file}`) };
    for (const text of texts) assert.ok(own[text] || shared.some((dict) => dict[text]?.[lang]), `${lang} does not translate "${text}"`);
  }
});

test('service credit entries are named for people, not after their database kind', () => {
  assert.equal(creditEntryName('membership', 'organizer'), 'Organizer membership');
  assert.equal(creditEntryName('membership', 'contributor'), 'Creator membership');
  assert.equal(creditEntryName('credit_topup'), 'Credits added');
  assert.equal(creditEntryName('a_new_kind'), 'a new kind');
});
