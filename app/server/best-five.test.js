// Native best-five showdown focus (ported from the Codex clone's REA-verified bestFiveFocus).
import test from 'node:test';
import assert from 'node:assert/strict';
import { bestFiveFocus, showdownFocus, boardShowdownFocus } from '../src/game/eval.ts';

const royal = ['Ah', 'Kh', 'Qh', 'Jh', 'Th'];

test('board-only Hold\'em winner focuses no hole cards', () => {
  assert.deepEqual(bestFiveFocus(['As', 'Ad'], royal), { hole: [], board: [0, 1, 2, 3, 4] });
});

test('equal-rank ordinal sum prefers diamonds over hearts (native NewHandVO rule)', () => {
  assert.deepEqual(bestFiveFocus(['Ah', 'Ad'], ['Ac', 'Kh', 'Qd', 'Js', 'Tc']), { hole: [1], board: [1, 2, 3, 4] });
});

test('Omaha 4/5/6 must use exactly two hole cards', () => {
  for (const count of [4, 5, 6]) {
    const hole = ['9h', '8h', '2c', '3c', '3d', '7d'].slice(0, count);
    assert.deepEqual(bestFiveFocus(hole, royal, true), { hole: [0, 1], board: [2, 3, 4] });
  }
});

test('short deck: A-6-7-8-9 straight and flush over full house', () => {
  assert.deepEqual(bestFiveFocus(['Ah', 'Kh'], ['6c', '7d', '8s', '9h', 'Qd'], false, true), { hole: [0], board: [0, 1, 2, 3] });
  assert.deepEqual(bestFiveFocus(['Ah', 'Kh'], ['Qh', 'Jh', '9h', 'As', 'Ad'], false, true), { hole: [0, 1], board: [0, 1, 2] });
});

test('both hole cards plus the highest-suit kicker', () => {
  assert.deepEqual(bestFiveFocus(['Ah', 'Ad'], ['Ac', 'As', 'Ks', 'Kd', '6s']), { hole: [0, 1], board: [0, 1, 2] });
});

test('does not mutate its inputs', () => {
  const hole = ['As', 'Ad'];
  const board = [...royal];
  const saved = JSON.stringify([hole, board]);
  bestFiveFocus(hole, board);
  assert.equal(JSON.stringify([hole, board]), saved);
});

test('returns null for incomplete, hidden or duplicate cards', () => {
  for (const [hole, board] of [
    [[], royal], [['As'], royal], [['As', 'Ad', 'Ac'], royal], [['As', 'Ad'], royal.slice(0, 4)],
    [['As', 'Ad'], ['As', ...royal.slice(1)]], [['??', '??'], royal],
  ]) assert.equal(bestFiveFocus(hole, board), null);
  assert.equal(bestFiveFocus(['2c', '3c'], royal, false, true), null, 'deuces are not in a short deck');
});

test('showdownFocus selects main-pot winners only and unions their board cards', () => {
  const board = ['2c', '7d', 'Ks', 'Kh', '9c'];
  const result = {
    reason: 'showdown',
    // Server shape: winners[].cards is the made five-card hand; hole cards live in hands[].
    winners: [
      { seat: 1, cards: ['Kd', 'Ks', 'Kh', 'Qs', '9c'], potIndex: 0 },
      { seat: 4, cards: ['9d', '9h', '9c', 'Ks', 'Kh'], potIndex: 1 },
    ],
    hands: [{ seat: 1, cards: ['Kd', 'Qs'] }, { seat: 4, cards: ['9d', '9h'] }],
  };
  const focus = showdownFocus(result, board, 'holdem');
  // Trip kings with Q and 9 kickers: both hole cards, Ks Kh 9c from the board.
  assert.deepEqual(focus.board, [2, 3, 4]);
  assert.deepEqual(focus.hole, { 1: [0, 1] }, 'side-pot winner is not focused');
});

test('showdownFocus is empty for fold wins, hidden cards, run-it-twice and short boards', () => {
  const board = ['2c', '7d', 'Ks', 'Kh', '9c'];
  const win = { seat: 1, cards: ['Kd', 'Ks', 'Kh', 'Qs', '9c'], potIndex: 0 };
  const hands = [{ seat: 1, cards: ['Kd', 'Qs'] }];
  assert.equal(showdownFocus({ reason: 'fold', winners: [win], hands }, board, 'holdem'), null);
  assert.equal(showdownFocus({ reason: 'showdown', runItTwice: true, winners: [win], hands }, board, 'holdem'), null);
  assert.equal(showdownFocus({ reason: 'showdown', winners: [win], hands }, board.slice(0, 4), 'holdem'), null);
  assert.equal(showdownFocus({ reason: 'showdown', winners: [win], hands: [{ seat: 1, cards: null }] }, board, 'holdem'), null);
  assert.equal(showdownFocus({ reason: 'showdown', winners: [win] }, board, 'holdem'), null, 'no hole cards known');
  assert.equal(showdownFocus(null, board, 'holdem'), null);
});

test('showdownFocus reads hole cards from hands, not the made five in winners (live payload)', () => {
  // Captured from a live OpenPlayers 'win' event: one winner across three pots.
  const result = {
    reason: 'showdown',
    board: ['7h', 'Kc', 'Jh', '7s', 'Ah'],
    winners: [0, 1, 2].map((potIndex) => ({ seat: 0, hand: 'Two Pair', cards: ['Ad', '7h', 'Kc', '7s', 'Ah'], potIndex })),
    hands: [{ seat: 0, cards: ['Ad', '9s'] }, { seat: 3, cards: null }],
  };
  const focus = showdownFocus(result, result.board, 'holdem');
  assert.deepEqual(focus.hole, { 0: [0] }, 'Ad plays, 9s does not');
  assert.deepEqual(focus.board, [0, 1, 3, 4]);
});

import { focusClass } from '../src/game/eval.ts';

test('focusClass lifts selected cards, dims the rest, and is inert without focus', () => {
  assert.equal(focusClass(undefined, 0), '');
  assert.equal(focusClass([0, 2], 2), 'focus-on');
  assert.equal(focusClass([0, 2], 1), 'focus-off');
  assert.equal(focusClass([], 0), 'focus-off', 'board-only winner dims both hole cards');
});

test('each run focuses its own winner and exactly five cards', () => {
  const boards = [['2c','3d','4h','9s','5s'], ['2c','3d','4h','9s','Kc']];
  const result = { reason:'showdown', runItTwice:true, hands:[{seat:0,cards:['As','Ad']},{seat:1,cards:['Ks','Kd']}], byBoard:[[{seat:0}],[{seat:1}]] };
  for (let i=0;i<2;i++) {
    const focus=boardShowdownFocus(result,boards,i,'holdem');
    assert.deepEqual(Object.keys(focus.hole),[String(i)]);
    assert.equal(focus.board.length+focus.hole[i].length,5);
  }
  assert.equal(boardShowdownFocus(result,boards,-1,'holdem'),null);
});
