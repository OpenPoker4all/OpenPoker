// Cards a player shows after the hand rest on the felt in front of that player and cover nothing: not an
// avatar or nameplate, not the board or the pot, not another shown hand.
//
// History: the first drop moved the card by (50 - seat%) x 0.65..0.9 px, a fixed pixel factor that ignored the
// stage size and the seat's CSS scale, so it landed on neighbouring avatars. The next fix pulled each hand 12%
// toward its own seat, which put hands of nearby seats 8-15 px apart. A dead-centre pile then covered the board.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SHOW_SCALES, showDropLayout, showDropOffset } from '../src/game/showDrop.ts';
import { seatLayout } from '../src/game/tableStage.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// Real stages and rendered sizes from the browser smoke: wide desktop, compact desktop, two phones.
const STAGES = [
  { name: 'desktop 1200x800', mode: 'wide', box: { left: 84, top: 118, width: 1032, height: 462 }, card: { width: 44, height: 62 }, avatar: 62, plate: { width: 104, height: 36 }, board: { width: 66, height: 92 } },
  { name: 'compact desktop 900x650', mode: 'wide', box: { left: 89, top: 120, width: 722, height: 323 }, card: { width: 30, height: 42 }, avatar: 46, plate: { width: 80, height: 28 }, board: { width: 52, height: 72 } },
  { name: 'phone 390x800', mode: 'portrait', box: { left: 0, top: 44, width: 390, height: 666 }, card: { width: 58, height: 82 }, avatar: 50, plate: { width: 82, height: 38 }, board: { width: 52, height: 72 } },
  { name: 'small phone 360x640', mode: 'portrait', box: { left: 0, top: 44, width: 360, height: 506 }, card: { width: 52, height: 72 }, avatar: 46, plate: { width: 76, height: 36 }, board: { width: 46, height: 64 } },
];
const rect = (cx, cy, width, height) => ({ left: cx - width / 2, right: cx + width / 2, top: cy - height / 2, bottom: cy + height / 2, width, height });
const overlap = (a, b, gap = 0) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;
const range = (n) => Array.from({ length: n }, (_, i) => i);

/** A table at showdown: seats on the rail, the board and pot in the middle, as the page lays them out. */
function table(stage, seats, shown) {
  const { box } = stage;
  const at = ([x, y]) => ({ x: box.left + (box.width * x) / 100, y: box.top + (box.height * y) / 100 });
  const anchors = seatLayout(seats, stage.mode).map(at);
  const centre = at([50, 45]);
  const obstacles = [
    ...anchors.flatMap((a) => [rect(a.x, a.y, stage.avatar, stage.avatar), rect(a.x, a.y + stage.avatar / 2 + stage.plate.height / 2, stage.plate.width, stage.plate.height)]),
    rect(centre.x, centre.y + stage.board.height * 0.05, stage.board.width * 5 + 24, stage.board.height), // the five board cards
    rect(centre.x, centre.y - stage.board.height / 2 - 18, 130, 26), // pot label
    rect(centre.x, centre.y + stage.board.height / 2 + 18, 150, 24), // hand strength label
  ];
  const hands = shown.map((seat) => ({ seat: anchors[seat], count: 2 }));
  return { anchors, obstacles, hands, centre };
}
const sizeOf = (stage, layout) => ({ width: stage.card.width * layout.scale, height: stage.card.height * layout.scale });
const cardRects = (stage, layout) => layout.spots.map((hand) => hand.map((p) => rect(p.x, p.y, sizeOf(stage, layout).width, sizeOf(stage, layout).height)));
const handRect = (rects) => ({ left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)), top: Math.min(...rects.map((r) => r.top)), bottom: Math.max(...rects.map((r) => r.bottom)) });

const lay = (stage, t) => showDropLayout(stage.box, t.hands, stage.card, t.obstacles, stage.mode, t.anchors);

const CASES = [[0], [1], [0, 1], [0, 1, 2], [2, 3]];

test('one shown hand rests in front of its player and covers nothing, at every screen size', () => {
  for (const stage of STAGES) for (const seats of [2, 6, 9]) for (const shown of CASES.filter((c) => c.every((s) => s < seats) && c.length <= 2)) {
    const t = table(stage, seats, shown);
    const layout = lay(stage, t);
    assert.equal(layout.clear, true, `${stage.name}, ${seats} seats, shown ${shown}: found a clear spot`);
    for (const rects of cardRects(stage, layout)) for (const r of rects) {
      t.obstacles.forEach((o, i) => assert.ok(!overlap(r, o), `${stage.name}, ${seats} seats, shown ${shown}: card covers obstacle ${i}`));
    }
  }
});

test('three players showing at once still cover nothing and none covers another', () => {
  for (const stage of STAGES) for (const seats of [6, 9]) {
    const t = table(stage, seats, [0, 1, 2]);
    const layout = lay(stage, t);
    const rects = cardRects(stage, layout);
    assert.equal(layout.clear, true, `${stage.name}, ${seats} seats: clear`);
    rects.flat().forEach((r, a, all) => {
      t.obstacles.forEach((o, i) => assert.ok(!overlap(r, o), `${stage.name}, ${seats} seats: card ${a} covers obstacle ${i}`));
      all.slice(a + 1).forEach((q, b) => assert.ok(!overlap(r, q), `${stage.name}, ${seats} seats: card ${a} covers card ${a + 1 + b}`));
    });
  }
});

test('every hand lands nearer its own player than any other player, wherever the felt has room', () => {
  // A phone with nine players has no free felt beside the middle seats once the board is out, so that
  // corner is covered by "covers nothing" above; everything else keeps hands with their players.
  const tables = (stage) => (stage.mode === 'wide' ? [6, 9] : [6]);
  for (const stage of STAGES) for (const seats of tables(stage)) for (const shown of [[1], [1, 2], [0, 1, 2]]) {
    const t = table(stage, seats, shown);
    const layout = lay(stage, t);
    cardRects(stage, layout).forEach((rects, h) => {
      const own = t.hands[h].seat;
      const box = handRect(rects);
      const c = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
      const dist = (a) => Math.hypot(a.x - c.x, a.y - c.y);
      t.anchors.forEach((a) => assert.ok(dist(own) <= dist(a) + 0.01, `${stage.name}, ${seats} seats, shown ${shown}: hand ${h} is closer to another seat`));
    });
  }
});

test('a hand rests between its player and the middle of the table, not behind the player', () => {
  for (const stage of STAGES) {
    const t = table(stage, 6, [1, 3]);
    const layout = lay(stage, t);
    layout.spots.forEach((hand, h) => {
      const own = t.hands[h].seat;
      const box = handRect(cardRects(stage, layout)[h]);
      const c = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
      const toward = { x: t.centre.x - own.x, y: t.centre.y - own.y };
      assert.ok((c.x - own.x) * toward.x + (c.y - own.y) * toward.y > 0, `${stage.name}: hand ${h} sits on the table side of its player`);
    });
  }
});

test('the cards of a hand sit side by side without covering each other when there is room', () => {
  for (const stage of STAGES) {
    const t = table(stage, 6, [0]);
    const layout = lay(stage, t);
    const [a, b] = cardRects(stage, layout)[0];
    assert.equal(layout.step >= 1, true, `${stage.name}: no fan overlap needed for one hand`);
    assert.ok(!overlap(a, b), `${stage.name}: the two cards do not cover each other`);
    assert.equal(a.top, b.top, `${stage.name}: one line`);
  }
});

test('a hand keeps full size when the felt has room, and shrinks only as far as it must', () => {
  for (const stage of STAGES) {
    const one = lay(stage, table(stage, 6, [0]));
    assert.equal(one.scale, 1, `${stage.name}: one hand at full size`);
    for (const shown of [[0, 1, 2], [0, 1, 2, 3, 4, 5]]) {
      const t = table(stage, 6, shown);
      const layout = lay(stage, t);
      assert.ok(SHOW_SCALES.includes(layout.scale), `${stage.name}: scale ${layout.scale} is one of the allowed sizes`);
      assert.ok(layout.scale >= Math.min(...SHOW_SCALES), `${stage.name}: not smaller than ${Math.min(...SHOW_SCALES)}`);
    }
  }
});

test('a hand with smaller cards takes less room than one with larger cards', () => {
  const stage = STAGES[3];
  const t = table(stage, 6, [1]);
  const big = showDropLayout(stage.box, [{ ...t.hands[0], card: { width: 80, height: 112 } }], stage.card, t.obstacles, stage.mode, t.anchors);
  const small = showDropLayout(stage.box, [{ ...t.hands[0], card: { width: 30, height: 42 } }], stage.card, t.obstacles, stage.mode, t.anchors);
  const span = (l) => l.spots[0][1].x - l.spots[0][0].x;
  assert.ok(span(small) < span(big), 'the card spacing follows the hand\'s own card size');
  assert.ok(Math.abs(span(small) - 30 * small.scale * small.step) < 0.01, 'spacing is the hand\'s own card width');
});

test('every card stays inside the stage even when the felt is too crowded to be clear', () => {
  for (const stage of STAGES) {
    const t = table(stage, 9, range(9));
    const layout = lay(stage, t);
    for (const r of cardRects(stage, layout).flat()) {
      assert.ok(r.left >= stage.box.left - 0.5 && r.right <= stage.box.left + stage.box.width + 0.5, `${stage.name}: inside sideways`);
      assert.ok(r.top >= stage.box.top - 0.5 && r.bottom <= stage.box.top + stage.box.height + 0.5, `${stage.name}: inside vertically`);
    }
  }
});

test('when nothing is free the layout says so and still chooses the least crowded spot', () => {
  const stage = STAGES[0];
  const everything = [{ ...stage.box, right: stage.box.left + stage.box.width, bottom: stage.box.top + stage.box.height }];
  const layout = showDropLayout(stage.box, [{ seat: { x: 600, y: 500 }, count: 2 }], stage.card, everything, stage.mode);
  assert.equal(layout.clear, false);
  assert.ok(layout.spots[0].every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test('the layout is repeatable: the same table gives the same spots', () => {
  const stage = STAGES[2];
  const t = table(stage, 9, [0, 1, 2]);
  const a = lay(stage, t);
  const b = lay(stage, t);
  assert.deepEqual(a, b);
});

test('degenerate input gives an empty or finite layout, never NaN positions', () => {
  const stage = STAGES[0];
  const t = table(stage, 6, [0]);
  assert.deepEqual(showDropLayout(stage.box, [], stage.card, t.obstacles).spots, []);
  assert.deepEqual(showDropLayout(stage.box, [{ seat: t.anchors[0], count: 0 }], stage.card, t.obstacles).spots, [[]]);
  for (const card of [{ width: 0, height: 0 }, { width: Number.NaN, height: 10 }, { width: -5, height: 10 }]) {
    for (const mode of ['wide', 'portrait', undefined]) {
      const flat = showDropLayout(stage.box, t.hands, card, t.obstacles, mode).spots.flat();
      assert.ok(flat.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), `${JSON.stringify(card)} ${mode}`);
    }
  }
  const noSeat = showDropLayout(stage.box, [{ seat: { x: Number.NaN, y: Number.NaN }, count: 2 }], stage.card, t.obstacles);
  assert.ok(noSeat.spots.flat().every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), 'a seat that cannot be measured still gets a finite spot');
});

test('the offset carries the card from where it sits to its resting spot, whatever the seat scale', () => {
  for (const scale of [1, 0.85, 0.65, 0.5]) {
    const from = { x: 120, y: 700 };
    const to = { x: 600, y: 330 };
    const off = showDropOffset(from, to, scale);
    // translate is applied inside the scaled seat, so the screen move is offset x scale.
    assert.ok(Math.abs(from.x + off.x * scale - to.x) < 0.001, `@${scale}: x`);
    assert.ok(Math.abs(from.y + off.y * scale - to.y) < 0.001, `@${scale}: y`);
  }
});

test('the offset is exact for a known case, and a degenerate scale falls back to 1', () => {
  assert.deepEqual(showDropOffset({ x: 100, y: 200 }, { x: 500, y: 225 }, 0.5), { x: 800, y: 50 });
  for (const scale of [0, -1, Number.NaN, Infinity]) {
    assert.deepEqual(showDropOffset({ x: 100, y: 200 }, { x: 500, y: 225 }, scale), { x: 400, y: 25 }, `scale ${scale}`);
  }
});

test('the table measures what is on the felt and lays every shown hand out in front of its player', () => {
  const page = read('src/pages/TablePage.tsx');
  assert.doesNotMatch(page, /\(50 - px\) \* \(p\.isMe \? \.65 : \.9\)/, 'the fixed pixel factor is gone');
  assert.doesNotMatch(page, /'--show-x':/, 'the offset is not computed in render');
  assert.match(page, /placeShownCards\(/, 'the landing spots are measured after layout');
  const placer = read('src/game/placeShownCards.ts');
  assert.match(placer, /getBoundingClientRect/);
  assert.match(placer, /showDropLayout\(/, 'one layout for all shown hands');
  assert.match(placer, /\.avatar-wrap/, 'avatars are obstacles');
  assert.match(placer, /\.plate/, 'nameplates are obstacles');
  assert.match(placer, /\.pcard|\.board/, 'the board is an obstacle');
  assert.match(placer, /--show-scale/, 'a crowded table shrinks the shown cards');
  assert.doesNotMatch(read('src/game/showDrop.ts'), /SHOW_DROP_PULL/, 'no fixed pull toward the seat');
  assert.match(read('src/table-show-card.css'), /--show-scale/, 'the stylesheet applies the scale');
});
