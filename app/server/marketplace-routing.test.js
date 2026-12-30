import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { signInDestination, isPublicPath, isTableDestination, marketplaceAuthDestination, resolveEntryRoute } from '../src/lib/entryRoute.ts';

test('clean marketplace and owner URLs survive a direct visit or refresh', () => {
  assert.equal(resolveEntryRoute('', '/marketplace', '', '/'), '/marketplace');
  assert.equal(resolveEntryRoute('', '/marketplace/', '', '/'), '/marketplace');
  assert.equal(resolveEntryRoute('', '/marketplace/admin', '', '/'), '/admin?section=marketplace');
  assert.equal(resolveEntryRoute('', '/admin', '?section=users', '/'), '/admin?section=users');
});

test('player pages open from a typed address, while tables and unknown addresses do not', () => {
  for (const path of ['/tournaments', '/casino', '/slots', '/support', '/rewards', '/cashier']) assert.equal(resolveEntryRoute('', path, '', '/'), path);
  assert.equal(resolveEntryRoute('', '/tournaments/', '?id=cup', '/'), '/tournaments?id=cup');
  assert.equal(resolveEntryRoute('', '/table/holdem-1', '?buyin=100', '/'), '/');
  assert.equal(resolveEntryRoute('', '/no-such-page', '', '/'), '/');
});

test('explicit hash navigation wins over the clean URL, including login and game routes', () => {
  assert.equal(resolveEntryRoute('#/login?returnTo=marketplace', '/marketplace', '', '/'), '/login?returnTo=marketplace');
  assert.equal(resolveEntryRoute('#/table/holdem-1', '/marketplace', '', '/'), '/table/holdem-1');
  assert.equal(resolveEntryRoute('#/', '/marketplace', '', '/'), '/');
  assert.equal(resolveEntryRoute('', '/', '', '/?tab=home'), '/?tab=home');
});

test('authentication resumes only supported internal destinations', () => {
  assert.equal(marketplaceAuthDestination('/login?returnTo=marketplace'), '/marketplace');
  assert.equal(marketplaceAuthDestination('/admin?section=marketplace'), '/admin?section=marketplace');
  assert.equal(marketplaceAuthDestination('/login?returnTo=https%3A%2F%2Fexample.com'), null);
  assert.equal(marketplaceAuthDestination('/login?returnTo=//example.com'), null);
  assert.equal(marketplaceAuthDestination('/'), null);
});

test('login resumes the selected tournament and preserves its invitation when present', () => {
  assert.equal(marketplaceAuthDestination('/login?returnTo=tournaments&id=cup&invite=abc'), '/tournaments?id=cup&invite=abc');
  assert.equal(marketplaceAuthDestination('/login?returnTo=tournaments&id=cup'), '/tournaments?id=cup');
  assert.equal(marketplaceAuthDestination('/tournaments?id=cup&invite=abc'), '/tournaments?id=cup&invite=abc');
});

test('the public presentation URL survives a direct visit or refresh', () => {
  assert.equal(resolveEntryRoute('', '/presentation', '', '/'), '/presentation');
  assert.equal(resolveEntryRoute('', '/presentation/', '', '/'), '/presentation');
  assert.equal(resolveEntryRoute('#/login', '/presentation', '', '/'), '/login');
});

test('guest entry from a shared public tournament returns to the selected event', () => {
  assert.equal(marketplaceAuthDestination('/tournaments?id=play-rotation-997956'), '/tournaments?id=play-rotation-997956');
});

test('creators and club casino slugs survive direct visits and login redirects safely', () => {
  assert.equal(resolveEntryRoute('', '/creators', '', '/'), '/creators');
  assert.equal(resolveEntryRoute('', '/c/players-room', '', '/'), '/c/players-room');
  assert.equal(resolveEntryRoute('', '/c/BAD', '', '/'), '/');
  assert.equal(marketplaceAuthDestination('/login?returnTo=creators'), '/creators');
  assert.equal(marketplaceAuthDestination('/login?returnTo=c%2Fplayers-room'), '/c/players-room');
  assert.equal(marketplaceAuthDestination('/c/players-room'), '/c/players-room');
  assert.equal(marketplaceAuthDestination('/login?returnTo=c%2F..%2Fadmin'), null);
});

test('public club links open directly but authentication falls back to the poker lobby', () => {
  assert.equal(resolveEntryRoute('', '/creators', '', '/'), '/creators');
  assert.equal(resolveEntryRoute('', '/c/red-aces', '', '/'), '/c/red-aces');
  assert.equal(resolveEntryRoute('', '/c/../admin', '', '/'), '/');
  assert.equal(resolveEntryRoute('', '/organizers', '?club=42', '/'), '/organizers?club=42');
  for (const route of ['/organizers?club=42', '/login?returnTo=organizers', '/login?returnTo=organizers&club=42', '/login?returnTo=organizers&club=42%26admin']) {
    assert.equal(marketplaceAuthDestination(route), null);
  }
});

test('guest entry keeps the exact Club game, without arbitrary redirects', () => {
  for (const game of ['blackjack','roulette','baccarat','dragontiger','sicbo','crash']) {
    const route = '/casino?game=' + game;
    assert.equal(marketplaceAuthDestination(route), route);
  }
  assert.equal(marketplaceAuthDestination('/slots/disco-cat'), '/slots/disco-cat');
  for (const route of ['/slots','/slots/other','/casino','/casino?game=other','/casino?game=crash&next=external','/login?returnTo=casino']) {
    assert.equal(marketplaceAuthDestination(route), null);
  }
});

test('explicit Poker links survive direct visits and sign-in while ordinary login has no forced destination', () => {
  const poker = '/?play=1&game=plo';
  assert.equal(resolveEntryRoute('', '/', '?play=1&game=plo', '/'), poker);
  assert.equal(marketplaceAuthDestination(poker), poker);
  assert.equal(marketplaceAuthDestination('/login'), null);
});

test('a shared table link keeps its table through guest entry, log in and sign-up, only to watch', () => {
  assert.equal(marketplaceAuthDestination('/table/nlh-gold-01?observe=1'), '/table/nlh-gold-01?observe=1');
  assert.equal(marketplaceAuthDestination('/table/nlh-gold-01'), '/table/nlh-gold-01?observe=1');
  // A link must not spend a newcomer's balance: its buy-in, seat and entry intent are not carried over.
  assert.equal(marketplaceAuthDestination('/table/nlh-gold-01?buyin=5000&seat=2&spinEntry=x'), '/table/nlh-gold-01?observe=1');
  for (const route of ['/table', '/table/', '/table/a/b', '/table/..%2Fadmin', '/table/' + 'a'.repeat(121), '/login?returnTo=table']) {
    assert.equal(marketplaceAuthDestination(route), null, route);
  }
  assert.equal(isTableDestination('/table/nlh-gold-01?observe=1'), true);
  for (const route of [null, '/', '/tournaments?id=cup']) assert.equal(isTableDestination(route), false);
});

test('a visitor who could not get a guest account is not sent to a table that needs one', () => {
  const login = readFileSync(new URL('../src/pages/Login.tsx', import.meta.url), 'utf8');
  assert.match(login, /const entered = isGuest \|\| await enterGuest\(\);/);
  assert.match(login, /entered \|\| !isTableDestination\(target\) \? target : null/);
});

test('signed-out visitors can open Help & Support, on the main site and on a club address', () => {
  for (const tenant of [null, 'red-aces']) {
    assert.equal(isPublicPath(tenant, '/support'), true);
    assert.equal(isPublicPath(tenant, '/support?from=github'), true);
    for (const route of ['/creators', '/organizers?club=42', '/c/red-aces']) assert.equal(isPublicPath(tenant, route), true, route);
    for (const route of ['/supporters', '/support/admin', '/cashier', '/admin', '/my-page', '/?play=1']) assert.equal(isPublicPath(tenant, route), false, route);
  }
  // The bare address is the lobby on the main site and the club's own page on a club address.
  assert.equal(isPublicPath(null, '/'), false);
  assert.equal(isPublicPath('red-aces', '/'), true);
});

test('signing in from Help & Support returns there', () => {
  assert.equal(marketplaceAuthDestination('/login?returnTo=support'), '/support');
  assert.equal(marketplaceAuthDestination('/support'), '/support');
});

test('ordinary admin sign-in opens Admin before a Club, without overriding deliberate links', () => {
  const clubs = [{ slug: 'players-room' }, { slug: 'older' }];
  const admin = { is_admin: true, clubs };
  assert.equal(signInDestination('/login', admin, '/poker'), '/admin');
  assert.equal(signInDestination('/', { is_admin: true }, '/'), '/admin');
  assert.equal(signInDestination('/admin?section=marketplace', admin, '/'), '/admin?section=marketplace');
  assert.equal(signInDestination('/login?returnTo=c/older', admin, '/'), '/c/older');
  assert.equal(signInDestination('/table/demo', admin, '/'), '/table/demo?observe=1');
  assert.equal(signInDestination('/login', { is_admin: false, clubs }, '/'), '/c/players-room');
  assert.equal(signInDestination('/login?returnTo=admin', { is_admin: false }, '/poker'), '/poker');
});
