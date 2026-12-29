import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');

test('the phone Poker screen does not repeat the bottom menu at the top', () => {
  const list = read('components/mobile/MobileGameList.tsx');
  const body = list.slice(list.indexOf('export function MobileGameList'), list.indexOf('/** Back bar'));
  assert.doesNotMatch(body, /network-links|More games/, 'no link strip above the game rows');
  for (const route of ['#/tournaments', '#/casino', '#/slots', '#/organizers']) {
    assert.ok(!body.includes(route), `${route} is not linked from the Poker screen`);
  }
});

test('the destinations the strip linked stay one tap away', () => {
  const nav = read('lib/phoneNav.ts');
  for (const route of ['/tournaments', '/casino', '/organizers']) {
    assert.ok(nav.includes(`to: '${route}'`), `${route} is in the bottom menu`);
  }
  const games = read('components/mobile/casinoGames.ts');
  assert.match(games, /key: 'slots'[^\n]*route: '\/slots'/, 'Slots is listed in the phone Casino');
});
