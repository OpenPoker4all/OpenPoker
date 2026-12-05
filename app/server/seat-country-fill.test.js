// Seats show the player's real country, as on GG. Tournament seating copies only id, nick and
// avatar, so the country is filled in from the account before the table state goes out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSeatCountryFiller } from './seat-country-fill.js';

const seats = (...players) => players.map((player, index) => ({ index, player }));

test('a seat without a country gets the account country, upper-cased', () => {
  const fill = createSeatCountryFiller((id) => ({ 1: 'ro', 2: 'BR' })[id] ?? '');
  const table = seats({ id: 1, nick: 'a', country: '' }, null, { id: 2, nick: 'b' });
  fill(table);
  assert.equal(table[0].player.country, 'RO');
  assert.equal(table[2].player.country, 'BR');
});

test('a known country is kept and invalid values are ignored', () => {
  const fill = createSeatCountryFiller(() => 'xyz');
  const table = seats({ id: 1, nick: 'a', country: 'DE' }, { id: 3, nick: 'c', country: '' });
  fill(table);
  assert.equal(table[0].player.country, 'DE');
  assert.equal(table[1].player.country, '');
});

test('each account is looked up once, misses included', () => {
  let calls = 0;
  const fill = createSeatCountryFiller((id) => { calls += 1; return id === 1 ? 'RO' : ''; });
  for (let i = 0; i < 5; i += 1) fill(seats({ id: 1, nick: 'a' }, { id: 4, nick: 'bot' }));
  assert.equal(calls, 2);
});

test('the table state is filled before every broadcast', () => {
  const index = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(index, /fillSeatCountries\(table\.seats\)/);
});
