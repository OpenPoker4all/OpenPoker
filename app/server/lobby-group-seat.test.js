import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { groupAvgPot, groupTables, stakeMoney } from '../src/lib/lobbyFilters.ts';
import { lobbyViewFor, rememberLobbyView } from '../src/lib/lobbyView.ts';

const gt = (id, over = {}) => ({
  id, name: id, game: 'holdem', category: 'Low', sb: 50, bb: 100, ante: 0, min_buyin: 4000, max_buyin: 10000,
  seats: 6, speed: 'Normal', featured: false, players: 0, wait: 0, avgPot: 0, vpip: 0, handsPerHour: 0, running: true, ...over,
});
const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};

test('Seat me picks the fullest table that still has a free seat', () => {
  const [g] = groupTables([gt('full', { players: 6 }), gt('two', { players: 2 }), gt('five', { players: 5 }), gt('five-b', { players: 5 })]);
  assert.equal(g.bestSeat.id, 'five', 'most players with a seat open; lobby order on ties');
  assert.equal(g.firstFree.id, 'two', 'firstFree keeps its lobby-order meaning');
  const [empty] = groupTables([gt('a'), gt('b')]);
  assert.equal(empty.bestSeat.id, 'a');
  const [full] = groupTables([gt('f1', { players: 6 }), gt('f2', { players: 6 })]);
  assert.equal(full.bestSeat, null);
});

test('stakeMoney keeps cents, shortens thousands and never prints "$"', () => {
  assert.equal(stakeMoney(50), '0.50');
  assert.equal(stakeMoney(100), '1');
  assert.equal(stakeMoney(250), '2.50');
  assert.equal(stakeMoney(2000), '20');
  assert.equal(stakeMoney(150_000), '1.5K');
  assert.equal(stakeMoney(1_000_000), '10K');
});

test('groupAvgPot averages only tables that played', () => {
  assert.equal(groupAvgPot([{ avgPot: 4000 }, { avgPot: 0 }, { avgPot: 2000 }]), 3000);
  assert.equal(groupAvgPot([{ avgPot: 0 }]), 0);
  assert.equal(groupAvgPot([]), 0);
});

test('the lobby opens on Group View on desktop and remembers the choice', () => {
  const s = memory();
  assert.equal(lobbyViewFor(s, true), 'group');
  assert.equal(lobbyViewFor(s, false), 'table', 'the phone keeps its table list');
  rememberLobbyView('table', s);
  assert.equal(lobbyViewFor(s, true), 'table');
  s.setItem('op.lobbyView', 'junk');
  assert.equal(lobbyViewFor(s, true), 'group');
  assert.equal(lobbyViewFor(null, true), 'group');
});

test('Seat me and the group rows use the new helpers', () => {
  const action = readFileSync(new URL('../src/components/GroupCardAction.tsx', import.meta.url), 'utf8');
  assert.match(action, /onJoin\(bestSeat\)/);
  assert.match(action, /label = 'Seat me'/);
  assert.match(action, />\{label\}</);
  const rows = readFileSync(new URL('../src/components/LobbyGroupRows.tsx', import.meta.url), 'utf8');
  assert.match(rows, /stakeMoney\(group\.sb\)/);
});

test('a double-click on a control inside a row never joins through the row', () => {
  const rows = readFileSync(new URL('../src/components/LobbyGroupRows.tsx', import.meta.url), 'utf8');
  assert.match(rows, /const onButton = \(e: React\.MouseEvent\) => \(e\.target as HTMLElement\)\.closest\('button'\) !== null;/);
  assert.match(rows, /onDoubleClick=\{\(e\) => \{ if \(!onButton\(e\) && !full\) onJoin\(t\); \}\}/);
  assert.match(rows, /onDoubleClick=\{\(e\) => \{ const seat = g\.bestSeat \?\? g\.firstFree; if \(!onButton\(e\) && seat\) onJoin\(seat\); \}\}/);
  assert.doesNotMatch(rows, /onDoubleClick=\{\(\) =>/);
});
