// SPDX-License-Identifier: AGPL-3.0-only
// The Marketplace, Creators, first-week, Support, ELO and Creator Studio pages: their headings, buttons and
// introductions read in the visitor's language. Licence answers, fee tables and technical plugin
// specifications on the Marketplace stay in English.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.join(import.meta.dirname, '../src');
const PLAY = path.join(SRC, 'lib/i18n-play');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');
const LANGUAGES = fs.readdirSync(PLAY).map((file) => file.replace('.json', ''));
const dictionary = Object.fromEntries(LANGUAGES.map((lang) => [lang, JSON.parse(fs.readFileSync(path.join(PLAY, `${lang}.json`), 'utf8'))]));

const TEXT = {
  'pages/Creators.tsx': ['How much could I earn?', 'Copy Directory Link', 'Sign in to Become a Creator', 'Open Creator Studio →', 'Browse Marketplace', 'Organizer Casinos', 'Loading creators…', 'Be one of the first Creators', 'Verified founding creator', 'View in Marketplace'],
  'pages/Marketplace.tsx': ['Skip to catalog', 'How it works', 'Browse plugins ↓', 'Browse the catalog', 'OpenPlayers Catalog', 'Explore the offers and send a request.', 'Availability and terms are confirmed before activation.', 'Search for a service or extension', 'No products match this search', 'View details', 'Coming soon', 'Quote confirmed individually', 'Choose a product', 'Send a request', 'Send request', 'The request does not make a payment.'],
};

test('the Marketplace and Creators pages are translated into every app language', () => {
  assert.equal(LANGUAGES.length, 29);
  for (const [file, texts] of Object.entries(TEXT)) {
    const source = read(file);
    for (const english of texts) {
      assert.ok(source.includes(english), `${file} no longer says "${english}"`);
      for (const lang of LANGUAGES) {
        assert.ok(dictionary[lang][english], `${lang} does not translate "${english}"`);
        assert.notEqual(dictionary[lang][english], english, `${lang} leaves "${english}" in English`);
      }
    }
  }
});

test('the Marketplace does not declare itself English, and card buttons are named in the chosen language', () => {
  const source = read('pages/Marketplace.tsx');
  assert.doesNotMatch(source, /className="marketplace" lang="en"/);
  assert.match(source, /aria-label=\{`\$\{t\('View details'\)\}: \$\{productName\}`\}/);
});

test('translated arrows and the copied tick stay on the text people tap', () => {
  for (const lang of LANGUAGES) {
    for (const [english, translated] of Object.entries(dictionary[lang])) {
      const symbol = english.match(/[→↓✓]$/)?.[0];
      if (symbol) assert.ok(translated.endsWith(symbol), `${lang}: ${english}`);
    }
  }
});

const NEW_PLAYER_TEXT = {
  'pages/Honeymoon.tsx': ['Start your first week with daily gifts, a welcome bonus and a mission path built for new players.', 'Claim welcome bonus', 'Claim daily gift', 'Your first week'],
  'pages/Ocean.tsx': ['Daily care bonus', 'Claim daily bonus', 'Qualifying hand', 'Split the payout'],
  'pages/Elo.tsx': ['How ELO works', 'No rated hands yet.'],
  'pages/Extras.tsx': ['Help & Support', 'Why are there bots?', 'Contact support', 'Edit profile'],
  'components/ContributorWorkspace.tsx': ['Before you can submit', 'Go to membership', 'Submit a tested contribution', 'Submit for approval', 'No submissions yet.'],
  'App.tsx': ['Page not found', 'This page does not exist or has moved.'],
};

test('first-week, Support, ELO, Creator Studio and missing-page texts are translated into every app language', () => {
  for (const [file, texts] of Object.entries(NEW_PLAYER_TEXT)) {
    const source = read(file).replaceAll('&amp;', '&');
    for (const english of texts) {
      assert.ok(source.includes(english), `${file} no longer says "${english}"`);
      for (const lang of LANGUAGES) {
        assert.ok(dictionary[lang][english], `${lang} does not translate "${english}"`);
        assert.notEqual(dictionary[lang][english], english, `${lang} leaves "${english}" in English`);
      }
    }
  }
});

test('an unknown address says the page was not found, not that it is still being built', () => {
  const source = read('App.tsx');
  assert.match(source, /default: return <NotFound \/>;/);
  assert.doesNotMatch(source, /being wired up/);
});

const ORGANIZER_TEXT = {
  'components/OrganizerWorkspace.tsx': ['My club', 'Overview', 'Payments', 'Membership', 'Host a game', 'Create cash table', 'Choose a game to host', 'START HERE', 'Your first game, step by step', 'Welcome your players.'],
  'components/OrganizerSuperAdminBanner.tsx': ['Start your club', '· Set up your website, invite members and host games. Game fees apply separately.', 'Review membership →', 'Marketplace plugins are not automatically purchased or unlocked.'],
  'components/ClubLibrary.tsx': ['CLUB SERVICES', 'Open Membership to see your plan.', 'Club plugins', 'Service credits available'],
  'components/OrganizerClubHome.tsx': ['Club profile', 'Member requests', 'No requests waiting.', 'Save public profile'],
  'components/SupportContact.tsx': ['How can we help?', 'Describe the issue…', 'Replies arrive in your'],
  'pages/Honeymoon.tsx': ['Today', 'First week is over'],
  'pages/Elo.tsx': ['Next division at', 'rated players'],
  'components/CreatorStudioOverview.tsx': ['In review or approved', 'Release Requirements'],
  'components/CashHero.tsx': ['Flush beats full house. 36-card action.'],
};

test('the Organizer workspace and the last player texts are translated into every app language', () => {
  for (const [file, texts] of Object.entries(ORGANIZER_TEXT)) {
    const source = read(file).replaceAll('&amp;', '&');
    for (const english of texts) {
      assert.ok(source.includes(english), `${file} no longer says "${english}"`);
      for (const lang of LANGUAGES) {
        assert.ok(dictionary[lang][english], `${lang} does not translate "${english}"`);
        assert.notEqual(dictionary[lang][english], english, `${lang} leaves "${english}" in English`);
      }
    }
  }
});

const START_TEXT = {
  'components/OrganizerStartChecklist.tsx': ['START HERE · ORGANIZER', 'Your first hosted game', 'Activate membership', 'Set up your club', 'Understand all three balances', 'Prepare a hosting budget', 'Create a free test or paid game', 'Invite and fund players', 'Monitor, pause or renew', 'Need a zero-cost rehearsal? The test opens watch-only and does not seat you or practice bots.'],
  'components/CreatorStudioOverview.tsx': ['START HERE · CREATOR', 'One source-to-market journey', 'Prerequisites & local test', 'Membership & publisher approval', 'Free marketplace listing', 'Optional paid offer', 'Failure recovery'],
  'pages/Lobby.tsx': ['Choose before creating', 'Free Play Money test', 'Resolve funded seats'],
  'pages/TablePage.tsx': ['Stop watching'],
  'App.tsx': ['My table'],
};

test('the first-game checklist, Creator journey and new table buttons are translated into every app language', () => {
  for (const [file, texts] of Object.entries(START_TEXT)) {
    const source = read(file);
    for (const english of texts) {
      assert.ok(source.includes(english), `${file} no longer says "${english}"`);
      for (const lang of LANGUAGES) {
        assert.ok(dictionary[lang][english], `${lang} does not translate "${english}"`);
        assert.notEqual(dictionary[lang][english], english, `${lang} leaves "${english}" in English`);
      }
    }
  }
  // The counts are one text, so a language can put the numbers where it needs them.
  assert.match(read('components/OrganizerStartChecklist.tsx'), /\{`\$\{completed\} of \$\{steps\.length\} ready\.`\}/);
  assert.match(read('components/CreatorStudioOverview.tsx'), /\/\$\{stages\.length\} ready`\}/);
  for (const lang of LANGUAGES) for (const key of ['{n} of {n} ready.', '{n}/{n} ready']) assert.equal(dictionary[lang][key].match(/\{n\}/g)?.length, 2, `${lang}: ${key}`);
});
