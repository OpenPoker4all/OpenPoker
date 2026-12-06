// A card shown after the hand is dropped in the middle of the felt, never on another seat's portrait.
// The old drop moved the card by (50 - seat%) x 0.65..0.9 px, a fixed pixel factor that ignored the
// stage size and the seat's own CSS scale, so it stopped short and landed on neighbouring avatars.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FELT_CENTRE, SHOW_DROP_PULL, showDropOffset, showDropTarget } from '../src/game/showDrop.ts';
import { seatLayout } from '../src/game/tableStage.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// Real stages from the browser smoke: wide desktop, compact desktop, two phones.
const STAGES = [
  { name: 'desktop 1200x800', mode: 'wide', box: { left: 84, top: 118, width: 1032, height: 462 }, cardWidth: 44 },
  { name: 'compact desktop 900x650', mode: 'wide', box: { left: 89, top: 120, width: 722, height: 323 }, cardWidth: 30 },
  { name: 'phone 390x800', mode: 'portrait', box: { left: 0, top: 44, width: 390, height: 666 }, cardWidth: 28 },
  { name: 'small phone 360x640', mode: 'portrait', box: { left: 0, top: 44, width: 360, height: 506 }, cardWidth: 26 },
];
const SEAT_COUNTS = [2, 3, 4, 5, 6, 7, 8, 9];
const centreOf = ({ box }) => ({
  x: box.left + (box.width * FELT_CENTRE[0]) / 100,
  y: box.top + (box.height * FELT_CENTRE[1]) / 100,
});
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const spotPx = (stage, spot) => ({ x: stage.box.left + (stage.box.width * spot[0]) / 100, y: stage.box.top + (stage.box.height * spot[1]) / 100 });

test('the felt centre is the same point the pot and chip moves aim at (50%, 45% of the stage)', () => {
  assert.deepEqual([...FELT_CENTRE], [50, 45]);
});

test('every seat, at every table size and viewport, drops its cards near the felt centre', () => {
  for (const stage of STAGES) {
    for (const seats of SEAT_COUNTS) {
      const spots = seatLayout(seats, stage.mode);
      spots.forEach((spot, seat) => {
        for (const count of [1, 2, 4]) {
          for (let index = 0; index < count; index++) {
            const at = showDropTarget(spot, stage.box, stage.cardWidth, index, count);
            const c = centreOf(stage);
            const label = `${stage.name}, ${seats} seats, seat ${seat}, card ${index + 1}/${count}`;
            // Within the pull toward the seat plus half the widest fan row of the stage centre.
            assert.ok(Math.abs(at.x - c.x) <= stage.box.width * (SHOW_DROP_PULL * 0.5 + 0.12), `${label}: x ${at.x} vs ${c.x}`);
            assert.ok(Math.abs(at.y - c.y) <= stage.box.height * (SHOW_DROP_PULL * 0.55 + 0.02), `${label}: y ${at.y} vs ${c.y}`);
          }
        }
      });
    }
  }
});

test('a dropped card clears every seat portrait (at least 2.5 cards, 60px, from its spot)', () => {
  for (const stage of STAGES) {
    const clearance = Math.max(60, stage.cardWidth * 2.5);
    for (const seats of SEAT_COUNTS) {
      const spots = seatLayout(seats, stage.mode);
      spots.forEach((own, seat) => {
        for (const [index, count] of [[0, 2], [1, 2], [0, 1]]) {
          const at = showDropTarget(own, stage.box, stage.cardWidth, index, count);
          spots.forEach((other, i) => {
            const gap = dist(at, spotPx(stage, other));
            assert.ok(gap >= clearance, `${stage.name}, ${seats} seats: seat ${seat}'s card ${index + 1}/${count} is ${Math.round(gap)}px from seat ${i}'s portrait`);
          });
        }
      });
    }
  }
});

test('the two cards of one hand land side by side around the drop point, not on top of each other', () => {
  const stage = STAGES[0];
  const spot = seatLayout(6, 'wide')[2];
  const [a, b] = [0, 1].map((i) => showDropTarget(spot, stage.box, stage.cardWidth, i, 2));
  assert.equal(a.y, b.y);
  assert.ok(b.x - a.x >= stage.cardWidth * 0.5, 'cards are at least half a card apart');
  assert.ok(b.x - a.x <= stage.cardWidth, 'and still read as one hand');
  const one = showDropTarget(spot, stage.box, stage.cardWidth, 0, 1);
  assert.ok(Math.abs((a.x + b.x) / 2 - one.x) < 0.001, 'the pair is centred where a single card would rest');
});

test('different seats rest in different places so two shown hands do not hide each other', () => {
  for (const stage of STAGES) {
    for (const seats of [6, 9]) {
      const spots = seatLayout(seats, stage.mode);
      const rests = spots.map((s) => showDropTarget(s, stage.box, stage.cardWidth, 0, 1));
      for (let i = 0; i < rests.length; i++) for (let j = i + 1; j < rests.length; j++) {
        assert.ok(dist(rests[i], rests[j]) >= 8, `${stage.name}, ${seats} seats: seats ${i} and ${j} rest ${dist(rests[i], rests[j]).toFixed(1)}px apart`);
      }
    }
  }
});

test('the offset carries the card from where it sits to the drop point, whatever the seat scale', () => {
  for (const stage of STAGES) {
    for (const scale of [1, 0.85, 0.65]) {
      const spot = seatLayout(6, stage.mode)[1];
      const from = { x: stage.box.left + 37, y: stage.box.top + stage.box.height - 22 };
      const want = showDropTarget(spot, stage.box, stage.cardWidth, 1, 2);
      const off = showDropOffset({ seat: spot, stage: stage.box, from, cardWidth: stage.cardWidth, index: 1, count: 2, scale });
      // translate is applied inside the scaled seat, so the screen move is offset x scale.
      assert.ok(Math.abs(from.x + off.x * scale - want.x) < 0.01, `${stage.name} @${scale}: x`);
      assert.ok(Math.abs(from.y + off.y * scale - want.y) < 0.01, `${stage.name} @${scale}: y`);
    }
  }
});

test('the offset is exact for a known case', () => {
  const stage = { left: 0, top: 0, width: 1000, height: 500 };
  // A seat sitting on the felt centre has no pull, and a single card has no fan.
  const off = showDropOffset({ seat: [50, 45], stage, from: { x: 100, y: 200 }, cardWidth: 40, index: 0, count: 1, scale: 0.5 });
  assert.deepEqual(off, { x: 800, y: 50 });
});

test('a degenerate scale falls back to 1 instead of throwing the card off the screen', () => {
  const stage = { left: 0, top: 0, width: 1000, height: 500 };
  for (const scale of [0, -1, Number.NaN, Infinity]) {
    const off = showDropOffset({ seat: [50, 45], stage, from: { x: 100, y: 200 }, cardWidth: 40, index: 0, count: 1, scale });
    assert.deepEqual(off, { x: 400, y: 25 }, `scale ${scale}`);
  }
});

test('the table positions shown cards from their measured position, not a fixed pixel factor', () => {
  const page = read('src/pages/TablePage.tsx');
  assert.doesNotMatch(page, /\(50 - px\) \* \(p\.isMe \? \.65 : \.9\)/, 'the fixed pixel factor is gone');
  assert.doesNotMatch(page, /'--show-x':/, 'the offset is no longer computed in render');
  assert.match(page, /placeShownCards\(/, 'the landing spot is measured after layout');
  assert.match(read('src/game/placeShownCards.ts'), /getBoundingClientRect/);
});
