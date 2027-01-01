// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { signInJoinsClub } from '../src/lib/entryRoute.ts';

const login = fs.readFileSync(new URL('../src/pages/Login.tsx', import.meta.url), 'utf8');
const NOTE = 'Log in or create a free account to join this club.';

test('sign-in opened from a club page knows it is for joining that club', () => {
  assert.equal(signInJoinsClub('/login?returnTo=c/golden-aces'), true);
  assert.equal(signInJoinsClub('/login?returnTo=c/ace'), true);
  assert.equal(signInJoinsClub('/login'), false);
  assert.equal(signInJoinsClub('/login?returnTo=marketplace'), false);
  assert.equal(signInJoinsClub('/login?returnTo=c/Bad_Slug'), false, 'only valid club addresses count');
  assert.equal(signInJoinsClub('/organizers?returnTo=c/golden-aces'), false, 'only the sign-in page');
});

test('the phone start screen and the sign-in form both say the account is for joining the club', () => {
  assert.match(login, /const joiningClub = signInJoinsClub\(route\);/);
  const splash = login.slice(login.indexOf('{splash ? ('), login.indexOf('<LoginHero />'));
  assert.ok(splash.includes(`{joiningClub && <p className="login2-club-note" role="status">${NOTE}</p>}`), 'start screen note');
  const form = login.slice(login.indexOf('<div className="login2-head">'), login.indexOf('<form onSubmit={submit}>'));
  assert.ok(form.includes(`joiningClub ? '${NOTE}'`), 'form subtitle');
});

test('the club note is readable on a phone, not the small capitals tagline style', () => {
  const css = fs.readFileSync(new URL('../src/phone-shell.css', import.meta.url), 'utf8');
  const rule = css.match(/\.login2-club-note\s*\{([^}]*)\}/);
  assert.ok(rule, 'a rule for the note exists');
  assert.doesNotMatch(rule[1], /text-transform:\s*uppercase/);
  assert.match(rule[1], /font-size:\s*(1[4-9]|2\d)px/);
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

test('closing the app install step keeps the page the new player was going to', () => {
  // Sign-up already sends a phone player to their page (a club, or Poker). If they then open
  // another page, the install step shows in front of it; installing or continuing in the browser
  // must reveal that page, not jump to Poker. Only the sign-in screen falls back to the landing.
  const store = fs.readFileSync(new URL('../src/lib/store.tsx', import.meta.url), 'utf8');
  for (const name of ['finishInstall', 'dismissInstall']) {
    const body = store.match(new RegExp(`const ${name} = useCallback\\(\\(\\) => \\{([\\s\\S]*?)\\n  \\}, `))?.[1];
    assert.ok(body, `${name} exists`);
    assert.doesNotMatch(body, /navigate\(landing\(\)\)/, `${name} must not always jump to the landing page`);
    assert.match(body, /leaveInstall\(\)/, `${name} closes the step through leaveInstall`);
  }
  assert.match(store, /const leaveInstall = useCallback\(\(\) => \{\n    setInstallGate\(false\);\n    if \(currentRoute\(\)\.split\('\?'\)\[0\] === '\/login'\) navigate\(landing\(\)\);\n  \}, \[navigate\]\);/);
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
