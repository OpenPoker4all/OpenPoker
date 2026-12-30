// A public cash table with only bots deals nothing: the screen says so, and never claims it runs by itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { waitsForPlayer } from '../src/game/waitingTable.ts';

const read = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const bot = { isBot: true }; const person = {}; const empty = { empty: true };
const idle = { street: 'idle', walletKind: 'play_money', private: false, players: [bot, bot, bot, empty] };

test('the invitation shows only while a public Play Money table waits for its first person', () => {
  assert.equal(waitsForPlayer(idle), true);
  assert.equal(waitsForPlayer({ ...idle, street: 'preflop' }), false, 'a running hand shows its pot');
  assert.equal(waitsForPlayer({ ...idle, street: 'ended' }), false);
  assert.equal(waitsForPlayer({ ...idle, players: [bot, person, empty] }), false, 'someone is already seated');
  assert.equal(waitsForPlayer({ ...idle, players: [empty, empty] }), false, 'no one to play against');
  assert.equal(waitsForPlayer({ ...idle, private: true }), false);
  assert.equal(waitsForPlayer({ ...idle, ownerId: 7 }), false, 'a hosted table plays with bots alone');
  assert.equal(waitsForPlayer({ ...idle, walletKind: 'organizer_chips' }), false, 'club tables follow their own rules');
  assert.equal(waitsForPlayer({ ...idle, tournament: {} }), false);
  assert.equal(waitsForPlayer({ ...idle, spin: {} }), false);
});

test('the sentence is in every language and the lobby no longer says tables run around the clock', () => {
  const words = JSON.parse(read('lib/i18n-dict-screens.json'));
  const line = words['Cards are dealt when you take a seat.'];
  const languages = Object.keys(words['Tournament lobby'] ?? Object.values(words)[0]);
  assert.deepEqual(Object.keys(line).sort(), languages.sort());
  assert.equal(new Set(Object.entries(line).filter(([code]) => code !== 'en').map(([, text]) => text)).has(line.en), false);
  assert.match(read('pages/TablePage.tsx'), /Cards are dealt when you take a seat\./);
  for (const file of ['components/CashHero.tsx', 'lib/desktopHero.ts']) assert.doesNotMatch(read(file), /running around the clock/);
});
