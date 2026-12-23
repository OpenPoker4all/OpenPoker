import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDeck, shuffle, score5, compareScores, bestHoldem, bestOmaha, cardStr, estimateEquity, allInEquity } from './poker.js';
import { cardId, holdemValue, omahaValue } from './hand-value.js';

// The array scores are the reference: showdowns are paid from them. This packs one into the
// number the fast ranking must return for the same hand.
const packed = (score) => [0, 1, 2, 3, 4, 5].reduce((n, i) => n * 16 + (score[i] || 0), 0);

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const ids = (cards) => Uint8Array.from(cards, cardId);

for (const shortDeck of [false, true]) {
  const label = shortDeck ? 'Short Deck' : 'standard';

  test(`every five-card ${label} hand has the reference value`, () => {
    const deck = makeDeck(shortDeck);
    const deckIds = ids(deck);
    const hand = new Uint8Array(5);
    let checked = 0;
    for (let a = 0; a < deck.length - 4; a++) for (let b = a + 1; b < deck.length - 3; b++) {
      for (let c = b + 1; c < deck.length - 2; c++) for (let d = c + 1; d < deck.length - 1; d++) {
        for (let e = d + 1; e < deck.length; e++) {
          // Every Short Deck hand, and one in seven of the 2.6 million standard ones.
          if (!shortDeck && (a + b + c + d + e) % 7) continue;
          hand[0] = deckIds[a]; hand[1] = deckIds[b]; hand[2] = deckIds[c]; hand[3] = deckIds[d]; hand[4] = deckIds[e];
          const expected = packed(score5([deck[a], deck[b], deck[c], deck[d], deck[e]], shortDeck));
          if (holdemValue(hand, 5, shortDeck) !== expected) assert.fail([a, b, c, d, e].map((i) => cardStr(deck[i])).join(' '));
          checked++;
        }
      }
    }
    assert.ok(checked > 350_000);
  });

  test(`six and seven card ${label} hands have the value of their best five`, () => {
    const rng = seeded(shortDeck ? 36 : 52);
    const deck = makeDeck(shortDeck);
    for (let trial = 0; trial < 20_000; trial++) {
      const cards = shuffle(deck, rng).slice(0, trial % 4 ? 7 : 6);
      const expected = packed(bestHoldem(cards.slice(0, 2), cards.slice(2), shortDeck).score);
      if (holdemValue(ids(cards), cards.length, shortDeck) !== expected) assert.fail(cards.map(cardStr).join(' '));
    }
  });
}

test('seven card hands packed with one suit or few ranks have the value of their best five', () => {
  const rng = seeded(7);
  const full = makeDeck();
  const pools = [
    full.filter((c) => c.s === 's' || (c.s === 'h' && c.v < 6)),
    full.filter((c) => c.v >= 11),
    full.filter((c) => c.v <= 6 || c.v === 14),
  ];
  for (const pool of pools) for (let trial = 0; trial < 5000; trial++) {
    const cards = shuffle(pool, rng).slice(0, 7);
    const expected = packed(bestHoldem(cards.slice(0, 2), cards.slice(2)).score);
    if (holdemValue(ids(cards), 7, false) !== expected) assert.fail(cards.map(cardStr).join(' '));
  }
});

test('Omaha hands with two to six hole cards have the value of their best two plus three', () => {
  const rng = seeded(4);
  const deck = makeDeck();
  for (let trial = 0; trial < 5000; trial++) {
    const holeCount = 2 + trial % 5;
    const cards = shuffle(deck, rng);
    const hole = cards.slice(0, holeCount);
    const board = cards.slice(holeCount, holeCount + 5);
    const expected = packed(bestOmaha(hole, board).score);
    if (omahaValue(ids(hole), holeCount, ids(board)) !== expected) assert.fail(`${hole.map(cardStr)} | ${board.map(cardStr)}`);
  }
});

test('values order hands exactly as compareScores does', () => {
  const rng = seeded(99);
  const deck = makeDeck();
  for (let trial = 0; trial < 5000; trial++) {
    const cards = shuffle(deck, rng);
    const a = cards.slice(0, 7), b = [...cards.slice(7, 9), ...cards.slice(2, 7)];
    const reference = compareScores(bestHoldem(a.slice(0, 2), a.slice(2)).score, bestHoldem(b.slice(0, 2), b.slice(2)).score);
    assert.equal(Math.sign(holdemValue(ids(a), 7, false) - holdemValue(ids(b), 7, false)), reference);
  }
});

// The bot's estimate as it was written on the reference scores, including how it deals.
function referenceEquity(hole, board, opponents, shortDeck, iterations, omaha) {
  const known = new Set([...hole, ...board].map(cardStr));
  const baseDeck = makeDeck(shortDeck).filter((c) => !known.has(cardStr(c)));
  const score = (h, b) => (omaha ? bestOmaha(h, b) : bestHoldem(h, b, shortDeck)).score;
  const holeCount = omaha ? hole.length : 2;
  let wins = 0, ties = 0;
  for (let it = 0; it < iterations; it++) {
    const deck = shuffle([...baseDeck], seeded(it * 7919 + 13 + board.length * 31));
    const missing = 5 - board.length;
    const fullBoard = [...board, ...deck.slice(0, missing)];
    const mine = score(hole, fullBoard);
    const others = Array.from({ length: opponents }, (_, o) => score(deck.slice(missing + o * holeCount, missing + (o + 1) * holeCount), fullBoard));
    const results = others.map((s) => compareScores(s, mine));
    if (results.some((r) => r > 0)) continue;
    if (results.includes(0)) ties++; else wins++;
  }
  return (wins + ties * 0.5) / iterations;
}

test('bots get exactly the same equity as before in every game and on every street', () => {
  const rng = seeded(2026);
  const games = [[false, false, 2], [true, false, 2], [false, true, 4], [false, true, 5], [false, true, 6]];
  for (const [shortDeck, omaha, holeCount] of games) for (const boardCount of [0, 3, 4, 5]) for (const opponents of [1, 2, 5]) {
    for (let trial = 0; trial < 3; trial++) {
      const cards = shuffle(makeDeck(shortDeck), rng);
      const hole = cards.slice(0, holeCount), board = cards.slice(holeCount, holeCount + boardCount);
      const iterations = omaha ? 15 : 40;
      assert.equal(
        estimateEquity(hole, board, opponents, shortDeck, iterations, omaha),
        referenceEquity(hole, board, opponents, shortDeck, iterations, omaha),
        `${hole.map(cardStr)} | ${board.map(cardStr)} against ${opponents}`,
      );
    }
  }
});

test('an estimate that runs out of cards still throws, so the bot uses its default', () => {
  const cards = makeDeck();
  assert.throws(() => estimateEquity(cards.slice(0, 6), [], 8, false, 1, true), RangeError);
});

test('a hand with too few cards is refused', () => {
  const cards = ids(makeDeck());
  assert.throws(() => holdemValue(cards, 4, false), RangeError);
  assert.throws(() => omahaValue(cards, 1, cards.subarray(6, 11)), RangeError);
  assert.throws(() => omahaValue(cards, 4, cards.subarray(6, 8)), RangeError);
});

test('all-in percentages match a count made with the reference scores', () => {
  const rng = seeded(11);
  for (const [shortDeck, omaha, holeCount] of [[false, false, 2], [true, false, 2], [false, true, 4]]) {
    for (let trial = 0; trial < 4; trial++) {
      const cards = shuffle(makeDeck(shortDeck), rng);
      const players = [0, 1, 2].map((n) => ({ id: n, seat: n, cards: cards.slice(n * holeCount, (n + 1) * holeCount) }));
      const board = cards.slice(3 * holeCount, 3 * holeCount + 4);
      const rest = cards.slice(3 * holeCount + 4);
      const shares = [0, 0, 0];
      for (const river of rest) {
        const scores = players.map((p) => (omaha ? bestOmaha(p.cards, [...board, river]) : bestHoldem(p.cards, [...board, river], shortDeck)).score);
        const top = scores.reduce((a, b) => (compareScores(b, a) > 0 ? b : a));
        const winners = scores.flatMap((s, i) => (compareScores(s, top) === 0 ? [i] : []));
        for (const i of winners) shares[i] += 1 / winners.length;
      }
      const result = allInEquity(players, board, { shortDeck, omaha });
      assert.equal(result.samples, rest.length);
      // Rounding to 100% may move one player by a couple of tenths.
      result.players.forEach((p, i) => assert.ok(Math.abs(p.percent - shares[i] * 100 / rest.length) < 0.21));
    }
  }
});
