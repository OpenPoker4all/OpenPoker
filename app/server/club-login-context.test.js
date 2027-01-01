// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { signInJoinsClub, marketplaceAuthDestination } from '../src/lib/entryRoute.ts';

test('sign-in opened from a club page knows it is for joining that club', () => {
  assert.equal(signInJoinsClub('/login?returnTo=c/golden-aces'), true);
  assert.equal(signInJoinsClub('/login?returnTo=c/ace'), true);
  assert.equal(signInJoinsClub('/login'), false);
  assert.equal(signInJoinsClub('/login?returnTo=marketplace'), false);
  assert.equal(signInJoinsClub('/login?returnTo=c/Bad_Slug'), false, 'only valid club addresses count');
  assert.equal(signInJoinsClub('/organizers?returnTo=c/golden-aces'), false, 'only the sign-in page');
});

test('a guest following the free request goes straight to registration and returns to the same club', () => {
  const route = '/login?form=register&returnTo=c%2Fplayers-room';
  assert.equal(signInJoinsClub(route), true);
  assert.equal(marketplaceAuthDestination(route), '/c/players-room');
});

test('on phones the language menu opens above the start screen, so every language can be tapped', () => {
  // The menu lives in the header. Header and body each make a stacking layer; with equal layers the
  // later body covered the menu, the club note and the logo included, and swallowed taps on it.
  const css = fs.readFileSync(new URL('../src/phone-shell.css', import.meta.url), 'utf8');
  const layer = (selector) => Number(css.match(new RegExp(`${RegExp.escape(selector)}\\s*\\{[^}]*z-index:\\s*(\\d+)`))?.[1]);
  const header = layer('.login2-splash .login2-top');
  const body = layer('.login2-splash-body');
  assert.ok(Number.isFinite(header) && Number.isFinite(body), 'both layers are set');
  assert.ok(header > body, `header layer ${header} must sit above body layer ${body}`);
});

test('registration keeps the recovery step without requiring installation', () => {
  const store = fs.readFileSync(new URL('../src/lib/store.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(store, /markInstallPending|installGate/);
  assert.match(store, /setSignupCode/);
});

test('Club header login preserves the Club for registration and login, without changing ordinary entry', async () => {
  const { clubLoginRoute, marketplaceAuthDestination, signInDestination } = await import('../src/lib/entryRoute.ts');
  for (const [route, host] of [['/', 'players-room.openplayers.live'], ['/c/players-room?install=1', 'openplayers.live']]) {
    const login = clubLoginRoute(route, host);
    assert.equal(signInJoinsClub(login), true);
    assert.equal(marketplaceAuthDestination(login), '/c/players-room');
    assert.equal(signInDestination(login, { is_admin: false }, '/'), '/c/players-room');
    assert.equal(signInDestination(login, { is_admin: false, activeTableId: 'live' }, '/'), '/table/live?resume=1');
  }
  for (const host of ['openplayers.live', 'www.openplayers.live', 'staging.openplayers.live', 'creators.openplayers.live', 'creator.openplayers.live', 'players-room.openplayers.live.example.org']) {
    assert.equal(clubLoginRoute('/', host), '/login');
  }
  for (const path of ['/?play=1', '/casino', '/c/invalid/path', '/c/abc%2Fdef']) {
    assert.equal(clubLoginRoute(path, 'players-room.openplayers.live'), '/login');
  }
});
