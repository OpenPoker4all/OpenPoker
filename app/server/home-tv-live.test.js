// OpenPlayers.TV on the home page draws live hands from /api/tv (server/tv.js). These cover the
// tile's seat layout and labels, and that the home row is wired to the live endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seatSpot, tvAmount, tvStatus } from '../src/lib/tvTable.ts';

test('seat 0 sits at the bottom centre and the seats go round clockwise', () => {
  assert.deepEqual(seatSpot(0, 6), { x: 50, y: 86 });
  const left = seatSpot(1, 6);
  assert.ok(left.x < 50 && left.y > 50, 'seat 1 is bottom-left');
  const top = seatSpot(3, 6);
  assert.equal(top.x, 50);
  assert.ok(top.y < 20, 'seat 3 of 6 is at the top');
});

test('bet spots sit between the seat and the middle', () => {
  for (let i = 0; i < 9; i += 1) {
    const s = seatSpot(i, 9);
    const b = seatSpot(i, 9, true);
    assert.ok(Math.abs(b.x - 50) <= Math.abs(s.x - 50));
    assert.ok(Math.abs(b.y - 50) <= Math.abs(s.y - 50));
  }
});

test('amounts read as Play Money (no "$") at cash tables and chips in tournaments', () => {
  assert.equal(tvAmount('cash', 50), '0.50');
  assert.equal(tvAmount('cash', 100), '1.00');
  assert.equal(tvAmount('cash', 125000), '1,250');
  assert.equal(tvAmount('cash', 2500000), '25K');
  assert.equal(tvAmount('tournament', 1500), '1,500');
  assert.equal(tvAmount('tournament', 25000), '25K');
});

test('the status line names the street and the pot', () => {
  assert.equal(tvStatus({ kind: 'tournament', street: 'flop', pot: 1200 }), 'Flop · Pot 1,200');
  assert.equal(tvStatus({ kind: 'cash', street: 'idle', pot: 0 }), 'Next hand');
});

test('the home TV row polls the live endpoint and opens the table to watch', () => {
  const feed = readFileSync(new URL('../src/components/home/HomeFeed.tsx', import.meta.url), 'utf8');
  const tile = readFileSync(new URL('../src/components/home/TvLiveTable.tsx', import.meta.url), 'utf8');
  assert.match(feed, /useTvTables\(/);
  assert.match(feed, /<TvLiveTable /);
  assert.match(tile, /observe=1/);
});
