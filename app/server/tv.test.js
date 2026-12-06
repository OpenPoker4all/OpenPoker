import test from 'node:test';
import assert from 'node:assert/strict';
import { TV_SLOTS, pickTvTables, tvView } from './tv.js';

const seat = (i, extra = {}) => ({
  seat: i, id: `u${i}`, nick: `P${i}`, avatar: '', stack: 1000, bet: 0, totalBet: 0, folded: false,
  allIn: false, inHand: true, sittingOut: false, isBot: true, cards: ['??', '??'], lastAction: null,
  winAmount: 0, country: 'RO', timeBank: 30, ...extra,
});
const state = (extra = {}) => ({
  id: 't1', name: 'NLH Bronze 04', game: 'holdem', sb: 50, bb: 100, ante: 0, seats: 6,
  handNo: 12, street: 'flop', board: ['As', 'Kd', '7c'], pot: 900, button: 0, actor: 'u2',
  players: [seat(0), seat(1, { folded: true, cards: [] }), seat(2, { bet: 200 }), { seat: 3, empty: true }],
  ...extra,
});

test('tvView keeps only what a watcher sees, never hidden cards', () => {
  const v = tvView(state(), { kind: 'cash' });
  assert.equal(v.street, 'flop');
  assert.deepEqual(v.board, ['As', 'Kd', '7c']);
  assert.equal(v.pot, 900);
  assert.equal(v.actor, 2, 'the acting player id becomes their seat');
  assert.equal(tvView(state({ actor: null })).actor, null);
  assert.equal(tvView(state({ actor: 'gone' })).actor, null);
  assert.deepEqual(v.players[0].cards, ['??', '??']);
  assert.deepEqual(v.players[3], { seat: 3, empty: true });
  assert.equal(v.players[2].bet, 200);
  for (const p of v.players) {
    assert.equal(p.id, undefined, 'no user ids');
    assert.equal(p.timeBank, undefined);
  }
});

test('tvView passes shown cards through and drops anything not a card', () => {
  const v = tvView(state({ players: [seat(0, { cards: ['Ah', '??'] }), seat(1, { cards: ['<b>', 'Qs'] })] }));
  assert.deepEqual(v.players[0].cards, ['Ah', '??']);
  assert.deepEqual(v.players[1].cards, ['??', 'Qs']);
});

test('tvView keeps preset avatars and drops uploaded images', () => {
  const v = tvView(state({ players: [seat(0, { avatar: '/assets/avatars/gg-01.jpg' }), seat(1, { avatar: 'data:image/png;base64,AAAA' })] }));
  assert.equal(v.players[0].avatar, '/assets/avatars/gg-01.jpg');
  assert.equal(v.players[1].avatar, '');
});

test('pickTvTables prefers hands in progress, then fuller tables, one per tournament', () => {
  const picked = pickTvTables([
    { id: 'idle-full', live: true, inHand: false, players: 6 },
    { id: 'cash-a', live: true, inHand: true, players: 4 },
    { id: 'mtt-1', live: true, inHand: true, players: 9, tournamentId: 'T' },
    { id: 'mtt-2', live: true, inHand: true, players: 8, tournamentId: 'T' },
    { id: 'cash-b', live: true, inHand: true, players: 2 },
    { id: 'empty', live: true, inHand: false, players: 1 },
  ]);
  assert.deepEqual(picked.map((t) => t.id), ['mtt-1', 'cash-a', 'cash-b', 'idle-full']);
});

test('pickTvTables never returns more than the TV slots', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, live: true, inHand: true, players: 3 }));
  assert.equal(pickTvTables(many).length, TV_SLOTS);
});
