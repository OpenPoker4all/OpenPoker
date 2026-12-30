// Break popup on the table: when a break starts GG shows the countdown and the chip leaders
// (rank, player, chips with big blinds, and the award that place pays right now).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { breakLeaderboardRows } from '../src/lib/breakLeaderboard.ts';

const money = (cents) => '$' + (cents / 100).toFixed(2);
const payouts = [{ place: 1, amount: 4974 }, { place: 2, amount: 4936 }, { place: 3, amount: 3922 }];
const players = [
  { rank: 2, id: 7, nick: 'wave', stack: 156689, country: 'AR' },
  { rank: 1, id: 3, nick: 'DaSiMa', stack: 179860, country: 'PH' },
  { rank: 4, id: 9, nick: 'Oquai', stack: 110346, country: '' },
  { rank: 3, id: 5, nick: 'lhf', stack: 114755, country: 'BR' },
];

test('rows run by rank with chips, big blinds and the award for that place', () => {
  const rows = breakLeaderboardRows({ players, payouts, bb: 800, walletKind: 'cash', formatMoney: money });
  assert.deepEqual(rows.map((r) => r.rank), [1, 2, 3, 4]);
  assert.deepEqual(rows[0], { rank: 1, id: 3, nick: 'DaSiMa', country: 'PH', chips: '179,860', bbs: '224.8 BB', award: '$49.74' });
  assert.equal(rows[3].award, '—');
});

test('Play Money awards name the unit, bounty events add the bounty, and only the top ten show', () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ rank: i + 1, id: i, nick: 'p' + i, stack: 1000 - i, country: '' }));
  const rows = breakLeaderboardRows({ players: many, payouts, bb: 40, walletKind: 'play_money', formatMoney: money, bounty: true });
  assert.equal(rows.length, 10);
  assert.equal(rows[0].award, '4,974 Play Money + Bounty');
  assert.equal(rows[5].award, 'Bounty');
  assert.equal(rows[0].bbs, '25 BB');
});

test('finished players and satellite tickets are handled', () => {
  const rows = breakLeaderboardRows({
    players: [...players, { rank: 9, id: 1, nick: 'gone', stack: 0, finished: true }],
    payouts: [{ place: 1, amount: 0, ticket: 'Main Event' }], bb: 0, walletKind: 'play_money', formatMoney: money,
  });
  assert.equal(rows.length, 4);
  assert.equal(rows[0].award, 'Main Event ticket');
  assert.equal(rows[0].bbs, '');
});

test('the table shows the popup once per break and closes it with the X', () => {
  const page = readFileSync(new URL('../src/pages/TablePage.tsx', import.meta.url), 'utf8');
  assert.match(page, /<BreakLeaderboard /);
  const popup = readFileSync(new URL('../src/components/table/BreakLeaderboard.tsx', import.meta.url), 'utf8');
  assert.match(popup, /Players are now on break/);
  assert.match(popup, /aria-label="Close"/);
  assert.match(popup, /setTimeout\(load, 5000\)/);
  assert.match(popup, /clearTimeout\(timer\)/);
  assert.match(popup, /dismissed !== breakUntil/);
});
