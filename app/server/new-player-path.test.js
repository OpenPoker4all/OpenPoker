// The new player's path (December 2026): one name to sign up with, one tap to a first hand, a word while
// waiting for cards, and notices that stay off the action buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quickBuyIn, quickSeatTable } from '../src/lib/quickSeat.ts';
import { signupNames } from '../src/lib/signupNames.ts';
import { SIGN_UP_ROUTE } from '../src/lib/entryRoute.ts';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const table = (id, extra = {}) => ({ id, game: 'holdem', sb: 100, bb: 200, min_buyin: 8000, max_buyin: 20000, seats: 6, players: 3, bots: 3, running: true, ...extra });

test('Play now picks the lowest stake with a free chair, and people before bots', () => {
  const tables = [
    table('high', { bb: 5000 }), table('bots'), table('people', { bots: 1 }), table('busier', { bots: 1, players: 4, bb: 400 }),
    table('full', { bb: 2, players: 6 }), table('empty', { bb: 2, players: 0, bots: 0 }), table('stopped', { bb: 2, running: false }),
    table('locked', { bb: 2, private: true }), table('owned', { bb: 2, owner_id: 7 }), table('club', { bb: 2, chip_economy: true }),
    table('omaha', { bb: 2, game: 'plo' }),
  ];
  assert.equal(quickSeatTable(tables).id, 'people');
  assert.equal(quickSeatTable([]), null);
  assert.equal(quickSeatTable([table('full', { players: 6 })]), null);
});

test('one tap buys in only when that is a small part of the balance', () => {
  assert.equal(quickBuyIn(table('a'), 600_000), 20_000);
  assert.equal(quickBuyIn(table('a'), 200_000), 20_000);
  assert.equal(quickBuyIn(table('a'), 199_999), null);
  assert.equal(quickBuyIn(table('a'), 0), null);
});

test('one typed name gives an account ID the server takes and the nickname as typed', () => {
  assert.deepEqual(signupNames('  River  Kate '), { login: 'River_Kate', nick: 'River Kate' });
  assert.deepEqual(signupNames('a.b-c_9'), { login: 'a.b-c_9', nick: 'a.b-c_9' });
  for (const bad of ['', 'ab', 'x'.repeat(21), 'Zoë', 'kate@example.test', 'a/b']) assert.equal(signupNames(bad), null, bad);
  assert.match(signupNames('x'.repeat(20)).login, /^[A-Za-z0-9_.\-]{3,24}$/);
});

test('"Create free account" opens the sign-up form, and a guest is not offered a second guest account', () => {
  assert.equal(SIGN_UP_ROUTE, '/login?form=register');
  for (const file of ['components/CasinoAccessBanner.tsx', 'components/QuickMenu.tsx', 'components/mobile/MobileAccountHub.tsx', 'pages/MyPage.tsx']) {
    assert.match(read(file), /(?:navigate|go)\([^)]*SIGN_UP_ROUTE/, file);
  }
  const login = read('pages/Login.tsx');
  assert.match(login, /const entered = isGuest \|\| await enterGuest\(\);/);
  assert.match(read('lib/store.tsx'), /keepGuest: Boolean\(user\?\.is_guest\)/);
  assert.match(login, /role="alert" ref=\{errorRef\}>\{err\}<\/div>\}\s*<button className="login2-cta"/, 'the message is beside the button');
});

test('desktop notices at a table leave the corner that holds Call and Raise', () => {
  assert.match(read('styles.css'), /@media \(min-width: 761px\) \{ body:has\(\.table-screen\) \.toasts \{ left: 12px; right: auto; top: 84px; bottom: auto; \} \}/);
});

test('the new texts are translated into every language', () => {
  const dict = JSON.parse(read('lib/i18n-dict-onboarding.json'));
  const languages = [...read('lib/i18n.tsx').matchAll(/code: '([a-z-]+)'/g)].map((match) => match[1]);
  const sources = ['pages/Login.tsx', 'pages/TablePage.tsx', 'lib/accountHub.ts'].map(read).join('\n');
  for (const text of ['Shown at the tables. You also log in with it.', 'At least 6 characters', 'Continue as guest', 'Account created',
    'Use 3 to 20 letters (A–Z), digits or spaces. Dots, dashes and underscores work too.', 'Your chips, tickets and progress came with you.',
    'You have a seat', 'Your cards come with the next hand.', 'Leave guest mode',
    'Guest progress stays on this device. Create a free account to keep chips, missions and hand history on every device.']) {
    assert.ok(sources.includes(text), `not on a page: ${text}`);
    for (const lang of languages) assert.ok(dict[text]?.[lang]?.trim(), `${lang}: ${text}`);
  }
});

test('a registered player is offered Play only when the table opens', () => {
  const list = read('components/tournaments/TournamentReferenceList.tsx');
  assert.match(list, /const tableOpen = !!selected && tableOpensFor\(selected, now\);/);
  assert.equal((list.match(/\{entryButton\}/g) || []).length, 2);
  assert.match(list, /tableOpen \? 'Play' : finalDay \? 'Qualified' : 'Registered'/);
  assert.equal((list.match(/>Play</g) || []).length, 0);
});
