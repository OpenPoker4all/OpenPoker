// Desktop table windows: placement, tiling, cascading and the turn queue (electron/windows.cjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { TABLE_WINDOW, CASCADE_STEP, isTableUrl, fitBounds, fitMinimum, tileGrid, tileBounds, cascadeBounds, nextWindowBounds, createTurnQueue } = require('../electron/windows.cjs');

const LAPTOP = { x: 0, y: 25, width: 1440, height: 815 };
const WIDE_MONITOR = { x: 1440, y: 0, width: 2560, height: 1400 };
const inside = (area, b) => b.x >= area.x && b.y >= area.y && b.x + b.width <= area.x + area.width && b.y + b.height <= area.y + area.height;
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('only a table address counts as a table window', () => {
  assert.equal(isTableUrl('https://openplayers.live/#/table/home-2-abc?buyin=100'), true);
  assert.equal(isTableUrl('http://127.0.0.1:5198/#/table/t1'), true);
  assert.equal(isTableUrl('https://openplayers.live/#/tournaments'), false);
  assert.equal(isTableUrl('https://openplayers.live/'), false);
  assert.equal(isTableUrl('not a url'), false);
});

test('a window larger than the screen is shrunk and moved fully onto it', () => {
  assert.deepEqual(fitBounds(LAPTOP, { x: 80, y: 60, width: 1200, height: 961 }), { x: 80, y: 25, width: 1200, height: 815 });
  assert.deepEqual(fitBounds(LAPTOP, { x: -400, y: 900, width: 800, height: 600 }), { x: 0, y: 240, width: 800, height: 600 });
  assert.deepEqual(fitBounds(LAPTOP, { x: 100, y: 100, width: 800, height: 600 }), { x: 100, y: 100, width: 800, height: 600 });
});

test('tiling picks the grid whose cells are closest to a table shape', () => {
  assert.deepEqual(tileGrid(LAPTOP, 1), { columns: 1, rows: 1 });
  assert.deepEqual(tileGrid(LAPTOP, 2), { columns: 2, rows: 1 });
  assert.deepEqual(tileGrid(LAPTOP, 4), { columns: 2, rows: 2 });
  assert.deepEqual(tileGrid(LAPTOP, 6), { columns: 3, rows: 2 });
  assert.deepEqual(tileGrid(WIDE_MONITOR, 6), { columns: 3, rows: 2 });
  assert.deepEqual(tileGrid({ x: 0, y: 0, width: 1080, height: 1920 }, 3), { columns: 1, rows: 3 });
});

for (const [name, area] of [['laptop', LAPTOP], ['second monitor', WIDE_MONITOR]]) {
  for (const count of [1, 2, 3, 4, 5, 6, 9, 12]) {
    test(`tiling ${count} tables on the ${name} fills the screen with no overlap`, () => {
      const cells = tileBounds(area, count);
      assert.equal(cells.length, count);
      assert.ok(cells.every((cell) => inside(area, cell)), 'every table is fully on the screen');
      for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) assert.ok(!overlap(cells[i], cells[j]), `tables ${i} and ${j} overlap`);
      const { columns, rows } = tileGrid(area, count);
      const covered = cells.reduce((sum, cell) => sum + cell.width * cell.height, 0);
      const full = count === columns * rows;
      if (full) assert.equal(covered, area.width * area.height, 'a full grid leaves no gap');
      assert.deepEqual({ x: cells[0].x, y: cells[0].y }, { x: area.x, y: area.y }, 'the first table starts in the top-left corner');
    });
  }
}

test('tiling nothing returns nothing', () => {
  assert.deepEqual(tileBounds(LAPTOP, 0), []);
});

test('cascading steps each table down and right, in the middle of the screen, and keeps all of them on it', () => {
  const size = { width: TABLE_WINDOW.width, height: TABLE_WINDOW.height };
  const cells = cascadeBounds(WIDE_MONITOR, 3);
  // The first four tables straddle the middle of the screen: the first starts a step and a half left of centre.
  assert.deepEqual(cells[0], { x: 1440 + 730 - 48, y: 0, ...size });
  assert.deepEqual(cells[1], { x: 1440 + 730 - 48 + CASCADE_STEP, y: CASCADE_STEP, ...size });
  assert.deepEqual(cells[2], { x: 1440 + 730 - 48 + 2 * CASCADE_STEP, y: 2 * CASCADE_STEP, ...size });
  assert.ok(cascadeBounds(WIDE_MONITOR, 40).every((cell) => inside(WIDE_MONITOR, cell)));
  // The laptop has room for two slots only (815 - 760 = 55 px of spare height): 154 px on either side.
  const many = cascadeBounds(LAPTOP, 12);
  assert.ok(many.every((cell) => inside(LAPTOP, cell)), 'a long cascade wraps instead of running off the screen');
  assert.deepEqual(many[0], { x: 154, y: 25, ...size });
  assert.deepEqual(many[1], { x: 154 + CASCADE_STEP, y: 25 + CASCADE_STEP, ...size });
  assert.deepEqual(many[2], many[0], 'the run starts again from the first slot once the screen is used up');
});

test('a cascade on a screen smaller than a table window shrinks the windows to the screen', () => {
  const small = { x: 0, y: 0, width: 1000, height: 600 };
  const cells = cascadeBounds(small, 2);
  assert.deepEqual(cells[0], { x: 0, y: 0, width: 1000, height: 600 });
  assert.deepEqual(cells[1], cells[0]);
});

test('a new table window opens on the first free cascade slot, never exactly on top of another', () => {
  const first = nextWindowBounds(LAPTOP, []);
  assert.deepEqual(first, { x: 154, y: 25, width: TABLE_WINDOW.width, height: TABLE_WINDOW.height }, 'the first table opens in the middle of the screen, not in its corner');
  const second = nextWindowBounds(LAPTOP, [first]);
  assert.deepEqual({ x: second.x, y: second.y }, { x: 154 + CASCADE_STEP, y: 25 + CASCADE_STEP });
  const moved = { ...first, x: 300, y: 200 };
  assert.deepEqual(nextWindowBounds(LAPTOP, [moved]), first, 'a slot is free again once its window was moved away');
  const full = [first, second];
  const third = nextWindowBounds(LAPTOP, full);
  assert.ok(inside(LAPTOP, third), 'with every slot taken the next window still opens on the screen');
});

test('a few px of screen height coming or going does not move where tables open', () => {
  // The Dock resizes as apps start and quit, and the usable height follows by a pixel or two.
  const before = { x: 0, y: 30, width: 2560, height: 951 };
  const after = { ...before, height: 953 };
  const first = nextWindowBounds(before, []);
  assert.equal(first.x, nextWindowBounds(after, []).x, 'the cascade starts at the same place');
  const second = nextWindowBounds(after, [first]);
  assert.deepEqual({ x: second.x - first.x, y: second.y - first.y }, { x: CASCADE_STEP, y: CASCADE_STEP });
});

test('a table a few px off its slot still holds it', () => {
  const [slot, next] = cascadeBounds(LAPTOP, 2);
  const nudged = { ...slot, x: slot.x + 9, y: slot.y - 6 };
  assert.deepEqual(nextWindowBounds(LAPTOP, [nudged]), next, 'the new table does not open on top of the nudged one');
});

test('the turn queue brings forward the table that has waited longest', () => {
  const turns = createTurnQueue();
  assert.equal(turns.next(null), null);
  turns.set(7, true);
  turns.set(9, true);
  turns.set(7, true);
  assert.deepEqual(turns.list(), [7, 9]);
  assert.equal(turns.next(3), 7, 'a table that needs no action gives way');
});

test('a table the player is acting on is never pushed behind another', () => {
  const turns = createTurnQueue();
  turns.set(7, true);
  turns.set(9, true);
  assert.equal(turns.next(9), null, 'the front table is waiting too: finish it first');
  turns.set(9, false);
  assert.equal(turns.next(9), 7, 'after acting, the next waiting table comes forward');
  turns.set(7, false);
  assert.equal(turns.next(9), null);
  assert.deepEqual(turns.list(), []);
});

test('tiling keeps every table at its smallest size or larger, overlapping evenly where the screen is too small', () => {
  // Six tables of 520 x 380 need more room than a 1440 x 815 screen has.
  const cells = tileBounds(LAPTOP, 6, TABLE_WINDOW);
  assert.equal(cells.length, 6);
  for (const cell of cells) {
    assert.ok(cell.width >= TABLE_WINDOW.minWidth && cell.height >= TABLE_WINDOW.minHeight);
    assert.ok(inside(LAPTOP, cell));
  }
  assert.deepEqual(cells.slice(0, 3).map((cell) => cell.x), [0, 460, 920], 'three columns spread evenly across the screen');
  assert.deepEqual([cells[0].y, cells[3].y], [25, 433], 'two rows that fit keep their exact halves');
});

test('tiling prefers a grid whose tables fit at their smallest size', () => {
  // Two columns of 515 px are too narrow; two rows of 400 px are not.
  const area = { x: 0, y: 0, width: 1030, height: 800 };
  assert.deepEqual(tileGrid(area, 2), { columns: 1, rows: 2 });
  assert.deepEqual(tileGrid({ x: 0, y: 0, width: 3200, height: 600 }, 6, TABLE_WINDOW), { columns: 6, rows: 1 }, 'a short, very wide screen lines the tables up');
  const cells = tileBounds({ x: 0, y: 0, width: 3200, height: 600 }, 6, TABLE_WINDOW);
  for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) assert.ok(!overlap(a, b));
});

test('tables that fit are tiled exactly as before, whatever the smallest size', () => {
  for (const count of [1, 2, 3, 4]) assert.deepEqual(tileBounds(LAPTOP, count, TABLE_WINDOW), tileBounds(LAPTOP, count));
  for (const count of [1, 2, 4, 6, 9]) assert.deepEqual(tileBounds(WIDE_MONITOR, count, TABLE_WINDOW), tileBounds(WIDE_MONITOR, count));
});

test('a screen smaller than a window\'s smallest size lowers that size to the screen', () => {
  assert.deepEqual(fitMinimum(LAPTOP, TABLE_WINDOW), { minWidth: 520, minHeight: 380 });
  assert.deepEqual(fitMinimum({ x: 0, y: 0, width: 910, height: 512 }, { minWidth: 360, minHeight: 640 }), { minWidth: 360, minHeight: 512 });
  assert.deepEqual(tileBounds({ x: 0, y: 0, width: 480, height: 320 }, 1, TABLE_WINDOW), [{ x: 0, y: 0, width: 480, height: 320 }]);
});
