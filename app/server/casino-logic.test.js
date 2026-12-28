// SPDX-License-Identifier: AGPL-3.0-only
// Pure rules behind the casino pages: celebration tiers, chips, wheel physics, hand totals, reels and the Crash curve.
import test from 'node:test';
import assert from 'node:assert/strict';
import { countUpAt, isCelebration, showsWin, winTier } from '../src/casino/logic/win.ts';
import { NO_BETS, chipStack, doubleBets, moveChip, placeChip, spotTotals, stakeOf, undoChip } from '../src/casino/logic/bets.ts';
import { OUTSIDE, numberSpot, spinFrame, spotWins, toRequest } from '../src/casino/logic/roulette.ts';
import { canDouble, handTotal, isNatural, totalLabel } from '../src/casino/logic/blackjack.ts';
import { cashValue, elapsedFor, hundredthsAt, pointAt, viewFor } from '../src/casino/logic/crash.ts';
import { lineStillGrowing, paidSymbol, planReels, reelStrip, winningCells } from '../src/casino/logic/reels.ts';
import { pockets, step } from '../src/lib/rouletteWheel.ts';
import { crashAt } from './crash-round.js';
import { PAYLINES } from './slots.js';
import { parseRouletteBets, settleRoulette } from './roulette-bets.js';

const LIMITS = { minBet: 10, maxBet: 1_000_000, singleStake: 100 };

test('getting back the stake or less is never celebrated as a win', () => {
  assert.equal(winTier(0, 100), 'none');
  assert.equal(winTier(40, 100), 'back');
  assert.equal(winTier(100, 100), 'back');
  assert.equal(isCelebration(winTier(100, 100)), false);
  assert.deepEqual([0, 40, 100, 101].map((p) => showsWin(winTier(p, 100), false)), [false, false, false, true]);
  assert.deepEqual([0, 40, 100, 101].map((p) => showsWin(winTier(p, 100), true)), [false, true, true, true], 'roulette shows every payout');
  assert.deepEqual([101, 500, 1500, 4000].map((p) => winTier(p, 100)), ['win', 'great', 'big', 'mega']);
});

test('a count-up starts at the old amount and ends exactly on the new one', () => {
  assert.equal(countUpAt(100, 733, 0), 100);
  assert.equal(countUpAt(100, 733, 1), 733);
  assert.ok(countUpAt(0, 1000, 0.5) > 500);
});

test('chips stack on spots, undo one at a time and never pass the limit', () => {
  const one = placeChip(NO_BETS, 'red', 100, 1000);
  const two = placeChip(one, numberSpot(7), 500, 1000);
  assert.deepEqual(spotTotals(placeChip(two, 'red', 100, 1000)), { red: 200, n7: 500 });
  assert.equal(placeChip(two, 'red', 500, 1000), two);
  assert.deepEqual(undoChip(two), one);
  assert.equal(stakeOf(doubleBets(one, 1000)), 200);
  assert.equal(doubleBets(two, 1000), two);
  assert.deepEqual(one, [{ spot: 'red', amount: 100 }]);
});

test('one-bet games move the stake to a new spot and add on the same one', () => {
  const start = moveChip(moveChip(NO_BETS, 'player', 100, 900), 'player', 200, 900);
  assert.deepEqual(spotTotals(start), { player: 300 });
  assert.deepEqual(spotTotals(moveChip(start, 'banker', 100, 900)), { banker: 300 });
});

test('chip stacks use the largest faces first', () => {
  assert.deepEqual(chipStack(1600, [50, 100, 500, 1000]), [1000, 500, 100]);
  assert.equal(chipStack(99_000, [50, 100, 500, 1000]).length, 5);
  assert.deepEqual(chipStack(10, [50, 100]), [50]);
});

test('the ball always ends in the pocket the server drew', () => {
  for (const number of pockets) {
    const end = spinFrame(number, 123.4, 1);
    const turns = (end.ball - end.wheel - pockets.indexOf(number) * step) / 360;
    assert.ok(Math.abs(turns - Math.round(turns)) < 1e-9, String(number));
    assert.ok(end.radius < 0.67);
    assert.equal(spinFrame(number, 0, 0.3).radius, 1);
  }
  assert.throws(() => spinFrame(37, 0, 1));
});

test('the layout, the request and the server agree on every winning spot', () => {
  const spots = [...OUTSIDE.map((o) => o.kind), ...pockets.map(numberSpot)];
  const placed = spots.map((spot) => ({ spot, amount: 100 }));
  const parsed = parseRouletteBets({ bets: toRequest(placed) }, LIMITS);
  assert.equal(parsed.stake, 4900);
  for (const n of pockets) {
    const { results, payout } = settleRoulette(parsed.bets, n);
    results.forEach((r) => assert.equal(r.payout > 0, spotWins(r.kind === 'number' ? numberSpot(r.value) : r.kind, n), `${r.kind} ${n}`));
    // 36 on the number, two dozens/columns at 3x, three even-money bets at 2x.
    assert.equal(payout, n === 0 ? 3600 : 3600 + 600 + 600);
  }
});

test('roulette keeps the single bet and rejects malformed layouts', () => {
  assert.deepEqual(parseRouletteBets({ kind: 'number', value: 17 }, LIMITS), { bets: [{ kind: 'number', value: 17, amount: 100 }], stake: 100 });
  const bad = [
    { bets: [] }, { bets: 'red' }, { kind: 'nope' }, { kind: 'number', value: 37 }, { kind: 'number', value: null }, { bets: [null] },
    { bets: [{ kind: 'constructor', amount: 100 }] }, { bets: [{ kind: 'red', amount: 5 }] }, { bets: [{ kind: 'red', amount: 100.5 }] },
    { bets: [{ kind: 'red', amount: '100' }] }, { bets: [{ kind: 'red', amount: -100 }] },
    { bets: [{ kind: 'red', amount: 100 }, { kind: 'red', amount: 100 }] },
    { bets: [{ kind: 'red', amount: 900_000 }, { kind: 'black', amount: 900_000 }] },
    { bets: Array.from({ length: 50 }, () => ({ kind: 'red', amount: 100 })) },
  ];
  for (const body of bad) assert.ok(parseRouletteBets(body, LIMITS).error, JSON.stringify(body).slice(0, 80));
});

test('blackjack totals read soft hands and hidden cards', () => {
  assert.deepEqual(handTotal(['As', '6d']), { total: 17, soft: true, known: true });
  assert.deepEqual(handTotal(['As', '6d', 'Kc']), { total: 17, soft: false, known: true });
  assert.deepEqual(handTotal(['As', 'Ad', '9c']), { total: 21, soft: true, known: true });
  assert.deepEqual(handTotal(['Ts', '??']), { total: 10, soft: false, known: false });
  assert.equal(totalLabel(['As', '6d']), '7 / 17');
  assert.equal(totalLabel(['As', 'Kd']), '21');
  assert.equal(isNatural(['As', 'Kd']), true);
  assert.equal(canDouble(['5s', '6d'], 100, 99), false);
  assert.equal(canDouble(['5s', '6d', '2c'], 100, 900), false);
});

test('the drawn Crash curve matches the server round', () => {
  for (const ms of [0, 400, 1800, 5000]) assert.equal(hundredthsAt(ms), Math.max(100, crashAt(5000, ms).hundredths));
  assert.ok(Math.abs(hundredthsAt(elapsedFor(3)) - 300) <= 1);
  assert.equal(cashValue(150, 133), 199);
  for (const ms of [100, 3000, 7000]) {
    const { x, y } = pointAt(ms, viewFor(ms));
    assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, String(ms));
  }
});

const column = (...s) => s;
const PLAIN = Array.from({ length: 5 }, (_, i) => column(['cherry', 'lemon', 'bell', 'star', 'cherry'][i], 'lemon', 'bell'));

test('reels slow down only for a premium line that already pays', () => {
  const premium = [column('cherry', 'seven', 'bell'), column('lemon', 'wild', 'star'), column('bell', 'seven', 'lemon'), column('star', 'cherry', 'bell'), column('lemon', 'bell', 'star')];
  assert.equal(lineStillGrowing(premium, PAYLINES, 2), false, 'two in a row pay nothing, so there is no tease');
  assert.equal(lineStillGrowing(premium, PAYLINES, 3), true);
  assert.equal(lineStillGrowing(premium, PAYLINES, 4), false);
  assert.deepEqual(planReels(premium, PAYLINES, false).map((r) => r.suspense), [false, false, false, true, false]);
  assert.ok(planReels(PLAIN, PAYLINES, false).every((r) => !r.suspense));
  assert.ok(planReels(premium, PAYLINES, true).every((r) => !r.suspense), 'quick spin never waits');
});

test('reel stops are in order and a strip starts on the result and ends on what was showing', () => {
  const stops = planReels(PLAIN, PAYLINES, false).map((r) => r.stopAt);
  assert.deepEqual([...stops].sort((a, b) => a - b), stops);
  const strip = reelStrip(['a', 'b', 'c'], ['x', 'y', 'z'], ['m'], 4, () => 0);
  assert.deepEqual(strip, ['a', 'b', 'c', 'm', 'm', 'm', 'm', 'x', 'y', 'z']);
});

test('winning cells follow the payline for the paid length', () => {
  const line = { line: 3, count: 3, amount: 50, symbols: ['wild', 'star', 'star', 'bell', 'bell'] };
  assert.deepEqual(winningCells(line, PAYLINES), [[0, 0], [1, 1], [2, 2]]);
  assert.equal(paidSymbol(line), 'star');
});

test('a card is slow enough to follow and its total never appears before it can be read', async () => {
  const { CARD, OPEN_CARD_MS, READ_FLIP_MS } = await import('../src/casino/logic/cards.ts');
  assert.ok(CARD.slide >= 700 && CARD.flip >= 800, 'slides and turns are unhurried');
  assert.ok(CARD.openAt < CARD.slide, 'a card dealt face up turns as it lands');
  assert.ok(READ_FLIP_MS > CARD.flip / 2 && READ_FLIP_MS < CARD.flip, 'the total waits until the face shows');
  assert.equal(OPEN_CARD_MS, CARD.openAt + CARD.flip);
});

test('a finished Crash round shows exactly the multiplier the server paid', async () => {
  const { multiplierText } = await import('../src/casino/logic/crash.ts');
  for (let hundredths = 100; hundredths <= 20000; hundredths += 1) {
    assert.equal(multiplierText(hundredths / 100, 0), `${(hundredths / 100).toFixed(2)}×`);
  }
  assert.equal(multiplierText(null, 0), '1.00×', 'a round in flight follows the curve');
});
