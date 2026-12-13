// Phone tab bar: five destinations, Home in the centre, and the tab each route lights up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeNavKey, landingRoute, PHONE_NAV } from '../src/lib/phoneNav.ts';

test('the tab bar has five items: organizers stay, the profile moved to the top-right avatar', () => {
  assert.deepEqual(PHONE_NAV.map((i) => i.key), ['poker', 'events', 'home', 'casino', 'organizers']);
  assert.equal(PHONE_NAV[2].kind, 'brand');
  assert.equal(PHONE_NAV.length, 5, 'the profile is reached from the top-right avatar, not the tab bar');
});

test('the Poker tab owns every play route, whatever the game', () => {
  assert.equal(activeNavKey('/?play=1'), 'poker');
  assert.equal(activeNavKey('/?play=1&game=plo'), 'poker');
  assert.equal(activeNavKey('/?game=plo&play=1'), 'poker');
});

test('tournaments, casino, clubs and creator ecosystem pages light their own tab', () => {
  assert.equal(activeNavKey('/tournaments'), 'events');
  assert.equal(activeNavKey('/propbet?create=last_longer'), 'events');
  assert.equal(activeNavKey('/slots/wild-jungle'), 'casino');
  assert.equal(activeNavKey('/organizers'), 'organizers');
  assert.equal(activeNavKey('/organiser?tab=my-casino'), 'organizers');
  assert.equal(activeNavKey('/c/players-room'), 'organizers');
  assert.equal(activeNavKey('/creators'), 'me');
  assert.equal(activeNavKey('/contributor'), 'me');
  assert.equal(activeNavKey('/marketplace'), 'me');
  assert.equal(activeNavKey('/my-page?tab=wallet'), 'me');
  assert.equal(activeNavKey('/cashier'), 'me');
});

test('home and unknown routes fall back to Home', () => {
  assert.equal(activeNavKey('/'), 'home');
  assert.equal(activeNavKey(''), 'home');
  assert.equal(activeNavKey('/leaderboard'), 'home');
  assert.equal(activeNavKey('/?play=10'), 'home');
});

test('login opens the Poker game list on phones and Holdem tables on desktop', () => {
  assert.equal(landingRoute(true), '/?play=1');
  assert.equal(landingRoute(true, '/casino'), '/?play=1');
  assert.equal(activeNavKey(landingRoute(true)), 'poker');
  assert.equal(landingRoute(false), '/?play=1&game=holdem');
});

test('guest entry preserves a tournament deep link on phone and desktop', () => {
  const route='/tournaments?id=scheduled-flip&tab=players';
  assert.equal(landingRoute(true,route),route);
  assert.equal(landingRoute(false,route),route);
  assert.equal(landingRoute(true,'/tournaments'),'/tournaments');
  assert.equal(landingRoute(true,'/tournaments-other'), '/?play=1');
  assert.equal(landingRoute(false,'https://example.com/tournaments'), '/?play=1&game=holdem');
});
