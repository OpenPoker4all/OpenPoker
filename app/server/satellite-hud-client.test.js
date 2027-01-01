// The satellite prize line on the table HUD. GG shows "Prize | 2 / 2 Ticket(s)": the tickets
// still to be won out of all the tickets the satellite awards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { satelliteTicketsLabel, tablePrizeText } from '../src/lib/tournamentPrizes.ts';

const seats = (n, cash = []) => [
  ...Array.from({ length: n }, (_, i) => ({ place: i + 1, amount: 0, ticket: 'Main Event' })),
  ...cash.map((amount, i) => ({ place: n + i + 1, amount })),
];

test('a satellite shows every ticket still to win while the field is larger than the seats', () => {
  assert.equal(satelliteTicketsLabel(seats(2), 7), '2 / 2 Tickets');
  assert.equal(satelliteTicketsLabel(seats(1), 9), '1 / 1 Ticket');
});

test('tickets left drop once fewer players remain than seats', () => {
  assert.equal(satelliteTicketsLabel(seats(3), 2), '2 / 3 Tickets');
  assert.equal(satelliteTicketsLabel(seats(3), 1), '1 / 3 Tickets');
});

test('cash places after the seats do not count as tickets', () => {
  assert.equal(satelliteTicketsLabel(seats(2, [700]), 5), '2 / 2 Tickets');
});

test('an unknown field shows all tickets, and a cash event shows nothing', () => {
  assert.equal(satelliteTicketsLabel(seats(2), null), '2 / 2 Tickets');
  assert.equal(satelliteTicketsLabel([{ place: 1, amount: 500 }], 4), null);
  assert.equal(satelliteTicketsLabel([], 4), null);
});

test('the table header prize follows the event: tickets, play chips or money', () => {
  const money = (cents) => '$' + (cents / 100).toFixed(2);
  assert.equal(tablePrizeText({ payouts: seats(3, [700]), playersLeft: 4, prizePool: 4000 }, 'play_money', money), '3 / 3 Tickets');
  assert.equal(tablePrizeText({ payouts: [{ place: 1, amount: 4000 }], playersLeft: 4, prizePool: 4000 }, 'play_money', money), '4,000 Play Money');
  assert.equal(tablePrizeText({ payouts: [], prizePool: 12550 }, 'cash', money), '$125.50');
});

test('the phone HUD hides the prize pool but keeps a satellite ticket line', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../src/table-phone-layout.css', import.meta.url), 'utf8');
  const hud = fs.readFileSync(new URL('../src/components/table/TournamentHud.tsx', import.meta.url), 'utf8');
  assert.match(css, /\.tt-hud-pool:not\(\.tt-hud-tickets\) \{ display: none; \}/);
  assert.match(hud, /tickets \? 'tt-hud-pool tt-hud-tickets'/);
});

test('target-stack progress replaces fixed seat counts and cash bubble predictions', async () => {
  const { bubbleStatus, minCashText, finishPrizeText } = await import('../src/lib/tournamentPrizes.ts');
  const payouts = [{ place: 1, amount: 0, ticket: 'target_stack:1800' }];
  assert.equal(bubbleStatus(payouts, 4), null);
  assert.equal(satelliteTicketsLabel(payouts, 4), 'Target 1,800');
  assert.equal(tablePrizeText({ payouts, heroStack: 1000 }, 'PLAY', String), '1,000 / 1,800 chips');
  assert.equal(minCashText(payouts, String), 'Target Stack (1,800) ticket');
  assert.equal(finishPrizeText({ ticket: 'Satellite ticket' }, String), 'Satellite ticket');
});
