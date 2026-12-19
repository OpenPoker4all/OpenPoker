// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clubAppLink, displayLink, onClubHost, routeAsksInstall, shareLink } from '../src/lib/clubLink.ts';

const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const site = read('pages/ClubCasinoSite.tsx');
const install = read('components/ClubAppInstall.tsx');
const club = 'https://golden-aces.openplayers.live';

test("the install adds the club's app only on the club's own link", () => {
  assert.equal(onClubHost(club, 'golden-aces.openplayers.live'), true);
  assert.equal(onClubHost(club, 'openplayers.live'), false);
  assert.equal(onClubHost(club, 'other-club.openplayers.live'), false);
  assert.equal(onClubHost('', 'golden-aces.openplayers.live'), false);
  assert.equal(onClubHost('not a url', 'golden-aces.openplayers.live'), false);
});

test("the organizer's app link opens the club with the install ready", () => {
  assert.equal(clubAppLink(club), 'https://golden-aces.openplayers.live/#/?install=1');
  assert.equal(clubAppLink(`${club}/`), 'https://golden-aces.openplayers.live/#/?install=1');
  assert.equal(clubAppLink(''), '');
  assert.equal(routeAsksInstall('/?install=1'), true);
  assert.equal(routeAsksInstall('/c/golden-aces?install=1'), true);
  assert.equal(routeAsksInstall('/?play=1'), false);
  assert.equal(routeAsksInstall('/'), false);
  assert.equal(displayLink(`${club}/`), 'golden-aces.openplayers.live');
});

async function withNavigator(overrides, run) {
  const saved = Object.fromEntries(Object.keys(overrides).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis.navigator, key)]));
  for (const [key, value] of Object.entries(overrides)) Object.defineProperty(globalThis.navigator, key, { value, configurable: true });
  try {
    return await run();
  } finally {
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis.navigator, key, descriptor);
      else delete globalThis.navigator[key];
    }
  }
}

test("sharing uses the phone's share sheet, and copies the link where there is none", async () => {
  const data = { title: 'Golden Aces Club', text: 'Join us', url: club };
  const copied = [];
  const clipboard = { writeText: async (text) => { copied.push(text); } };
  const shared = [];
  assert.equal(await withNavigator({ share: async (value) => { shared.push(value); }, clipboard }, () => shareLink(data)), 'shared');
  assert.deepEqual(shared, [data]);
  const abort = Object.assign(new Error('closed'), { name: 'AbortError' });
  assert.equal(await withNavigator({ share: async () => { throw abort; }, clipboard }, () => shareLink(data)), 'cancelled',
    'closing the share sheet copies nothing');
  assert.deepEqual(copied, []);
  assert.equal(await withNavigator({ share: async () => { throw new Error('NotAllowedError'); }, clipboard }, () => shareLink(data)), 'copied');
  assert.equal(await withNavigator({ share: undefined, clipboard }, () => shareLink(data)), 'copied');
  assert.deepEqual(copied, [club, club]);
  assert.equal(await withNavigator({ share: undefined, clipboard: undefined }, () => shareLink(data)), 'failed');
});

test("a club's page keeps visitors in the club: no All Clubs, and the cashier only for members and the owner", () => {
  assert.doesNotMatch(site, /All Clubs/);
  const actions = site.slice(site.indexOf('className="th-actions club-actions"'), site.indexOf('</header>', site.indexOf('club-actions')));
  const visitor = actions.slice(actions.indexOf("casino.membershipStatus === 'pending' ?"), actions.indexOf('<ClubAppInstall'));
  assert.ok(visitor.length > 0);
  assert.doesNotMatch(visitor, /cashier/i, 'a visitor has no club chips to manage');
  assert.equal(actions.match(/navigate\('\/cashier\?tab=clubs'\)/g)?.length, 2, 'the owner and approved members reach the cashier');
  assert.match(actions, /<ClubAppInstall clubName=\{casino\.name\} shareUrl=\{shareUrl\} onClubHost=\{onClubHost\(shareUrl\)\} spotlight=\{routeAsksInstall\(route\)\} \/>/,
    'everyone is offered the app, highlighted when opened from the app link');
  assert.match(site, /\{isOwner && <ClubAppInvite clubName=\{casino\.name\} shareUrl=\{shareUrl\} \/>\}/, 'only the owner gets the app link to post');
  assert.match(site, /document\.title = `\$\{casino\.name\} · Poker club`/);
});

test('a request waiting for the owner reads as a status, not as a red button to press again', () => {
  const actions = site.slice(site.indexOf('className="th-actions club-actions"'), site.indexOf('<ClubAppInstall', site.indexOf('club-actions')));
  const pending = actions.match(/\) : casino\.membershipStatus === 'pending' \? \(\s*(<button[^>]*>[^<]*<\/button>)\s*\) :/);
  assert.ok(pending, 'a pending request has its own branch');
  assert.match(pending[1], /className="th-btn"/, 'a secondary button');
  assert.doesNotMatch(pending[1], /th-btn-primary/);
  assert.match(pending[1], /onClick=\{\(\) => navigate\(`\/organizers\?club=\$\{casino\.ownerId\}`\)\}>Club hub<\/button>/);
  assert.match(site, /\{!isOwner && casino\.membershipStatus === 'pending' && <span className="th-pill">Request Pending<\/span>\}/,
    'the pill still names the state');
  assert.doesNotMatch(actions, /'Request Pending'/, 'the state is not repeated as a button label');
});

test('the club app button installs in one tap where the browser allows it, and explains the rest', () => {
  assert.match(install, /if \(isStandalone\(\)\) return null;/, 'no install offer inside the installed app');
  assert.match(install, /await promptInstall\(\)/);
  assert.match(install, /window\.location\.assign\(clubAppLink\(shareUrl\)\)/, "away from the club's link, the button opens it first");
  assert.match(install, /Add to Home Screen/);
  assert.match(install, /Install app/);
  assert.doesNotMatch(install, /th-btn-primary/, 'the app is a secondary action beside the red main one');
});

test('club cash tables name their game the way the lobby tabs do', async () => {
  const { cashGameLabel } = await import('../src/lib/cashGameLabel.ts');
  assert.equal(cashGameLabel('holdem'), 'Hold’em');
  assert.equal(cashGameLabel('omaha'), 'PLO');
  assert.equal(cashGameLabel('shortdeck'), 'Short Deck');
  assert.equal(cashGameLabel('rush'), 'Fast Fold');
  assert.equal(cashGameLabel('omaha5'), 'PLO-5', 'as the lobby names five-card Omaha');
  assert.equal(cashGameLabel('omaha6'), 'PLO-6');
  assert.equal(cashGameLabel('newgame'), 'Newgame', 'an unknown game reads as a word, not shouted');
  const page = readFileSync(new URL('../src/pages/ClubCasinoSite.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /\.game\.toUpperCase\(\)/);
  assert.match(page, /<dd>\{cashGameLabel\(t\.game\)\}<\/dd>/);
});
