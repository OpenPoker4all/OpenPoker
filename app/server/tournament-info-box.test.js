// Desktop table: GG keeps the tournament status in one small box in the top-left corner
// (level and time left, late registration countdown, 1st prize, players left).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { infoBoxRows, lateRegText } from '../src/lib/tournamentInfoBox.ts';
import { satelliteTicketsLabel } from '../src/lib/tournamentPrizes.ts';

const now = 1_000_000;
const money = (cents) => '$' + (cents / 100).toFixed(2);

test('late registration reads in seconds under a minute, then minutes, then hours', () => {
  assert.equal(lateRegText(now + 34_000, now), '34 sec');
  assert.equal(lateRegText(now + 12 * 60_000, now), '12 min');
  assert.equal(lateRegText(now + 95 * 60_000, now), '1h 35m');
  assert.equal(lateRegText(now - 1, now), null);
  assert.equal(lateRegText(null, now), null);
});

test('the box shows level and time left, late reg, 1st prize and players left', () => {
  const rows = infoBoxRows({
    level: 12, nextBlindAt: now + 316_000, registrationClosesAt: now + 34_000,
    payouts: [{ place: 1, amount: 5024 }, { place: 2, amount: 3000 }], playersLeft: 297, prizePool: 20000,
  }, now, 'cash', money);
  assert.deepEqual(rows, { level: 'Level 12', clock: '05:16', lateReg: '34 sec', prizeLabel: '1st Prize', prize: '$50.24', playersLeft: '297' });
});

test('the clock counts the break down, and late reg disappears once it closes', () => {
  const rows = infoBoxRows({ level: 4, breakUntil: now + 192_000, nextBlindAt: now + 900_000, registrationClosesAt: now - 5,
    payouts: [{ place: 1, amount: 4000 }], playersLeft: 9 }, now, 'play_money', money);
  assert.equal(rows.clock, '03:12');
  assert.equal(rows.lateReg, null);
  assert.equal(rows.prize, '4,000 Play Money');
});

test('a satellite shows the seats left instead of a 1st prize', () => {
  const payouts = [{ place: 1, amount: 0, ticket: 'Main' }, { place: 2, amount: 0, ticket: 'Main' }];
  const rows = infoBoxRows({ level: 1, payouts, playersLeft: 5, tickets: satelliteTicketsLabel(payouts, 5) }, now, 'play_money', money);
  assert.equal(rows.prizeLabel, 'Prize');
  assert.equal(rows.prize, '2 / 2 Tickets');
});

test('before the payouts exist the box falls back to the prize pool', () => {
  const rows = infoBoxRows({ level: 1, payouts: [], prizePool: 9000, playersLeft: null }, now, 'play_money', money);
  assert.deepEqual([rows.prizeLabel, rows.prize, rows.playersLeft, rows.clock], ['Prize pool', '9,000 Play Money', '—', '—']);
});

test('desktop shows the box instead of the wide strip; the phone keeps its own layout', () => {
  const desktop = readFileSync(new URL('../src/table-desktop.css', import.meta.url), 'utf8');
  assert.match(desktop, /stage-wide\)\[class\] \.tt-hud-box \{ display: grid;/);
  assert.match(desktop, /stage-wide\)\[class\] \.tt-hud-grid \{ display: none; \}/);
  assert.match(desktop, /stage-wide\)\[class\] \.tt-topbar-status \{ display: none; \}/);
  const premium = readFileSync(new URL('../src/table-premium.css', import.meta.url), 'utf8');
  assert.match(premium, /\.tt-hud-box \{ display: none;/);
});

test('the table snapshot carries when late registration closes', () => {
  const source = readFileSync(new URL('./table.js', import.meta.url), 'utf8');
  assert.match(source, /registrationClosesAt: this\.tournament\.registrationClosesAt \?\? null/);
});

test('the lobby crosses both break boundaries without waiting for another server poll', async () => {
  const { lobbyBreak } = await import('../src/lib/tournamentInfoBox.ts');
  const scheduled = { onBreak: false, nextBreakAt: now, breakEndsAt: null };
  const expected = { active: true, at: now + 60_000 };
  assert.deepEqual(lobbyBreak(scheduled, 1, now - 1), { active: false, at: now });
  assert.deepEqual(lobbyBreak(scheduled, 1, now), expected);
  const active = { onBreak: true, nextBreakAt: null, breakEndsAt: expected.at };
  assert.deepEqual(lobbyBreak(active, 1, expected.at - 1), expected);
  assert.equal(lobbyBreak(active, 1, expected.at), null);
  assert.equal(lobbyBreak(scheduled, 1, expected.at), null);
});
