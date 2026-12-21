// Desktop table: the seats and your cards follow the window's size, a hand run several times fits the
// felt, bets and markers keep off the pot and the board, and the window bar can be dragged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EMERALD_RAIL_RATIO, stageBox, wideScale, centerScale, runCardHeight } from '../src/game/tableStage.ts';
import { bounds, centreStep, clearMarkers } from '../src/game/placeMarkers.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
/** Your cards are drawn 60 px wide at seat scale 1 (table-desktop-pro.css). */
const HERO_CARD = 60;
const desktopStage = (width, height) => {
  const box = stageBox({ width, height, topBar: 42, actionBar: 116, wideRatio: EMERALD_RAIL_RATIO, desktop: true });
  return { box, scale: wideScale(box.width, { width, height }, true) };
};

test('your cards are larger than the 48 px they used to be at every desktop window size', () => {
  for (const [width, height, atLeast] of [[1100, 760, 60], [1170, 660, 60], [1200, 961, 78], [1440, 900, 88], [1920, 1080, 94]]) {
    const { scale } = desktopStage(width, height);
    assert.ok(HERO_CARD * scale >= atLeast, `${width}x${height}: ${HERO_CARD * scale} px`);
  }
});

test('desktop seats grow with the table and stop at 1.6 times their drawn size', () => {
  assert.equal(wideScale(760, { width: 1200, height: 961 }, true), 1);
  assert.equal(wideScale(1064, { width: 1440, height: 900 }, true), 1.4);
  assert.equal(wideScale(3000, { width: 3840, height: 2160 }, true), 1.6);
  const sizes = [[1170, 660], [1200, 961], [1440, 900], [1920, 1080]].map(([w, h]) => desktopStage(w, h).scale);
  assert.deepEqual([...sizes].sort((a, b) => a - b), sizes, 'a larger window never draws smaller seats');
});

test('a short desktop window (tables tiled on one screen) shrinks its seats, never below 0.6', () => {
  const tile = desktopStage(720, 450).scale;
  assert.ok(tile < 1 && tile >= 0.6, String(tile));
  assert.equal(wideScale(200, { width: 640, height: 400 }, true), 0.6);
});

test('a phone keeps its own three seat sizes, whatever the stage width', () => {
  assert.equal(wideScale(900, { width: 480, height: 800 }), 0.65);
  assert.equal(wideScale(900, { width: 844, height: 390 }), 0.85);
  assert.equal(wideScale(1400, { width: 1280, height: 720 }), 1);
});

test('the board and pot grow at half the seats rate', () => {
  assert.equal(centerScale(1.4, 1440), 1.2);
  assert.equal(centerScale(1, 1200), 1);
  assert.equal(centerScale(0.7, 720), 1);
  assert.equal(centerScale(0.65, 480), 0.65);
});

test('three boards fit between the top seat and your cards at every desktop window size', () => {
  for (const [width, height] of [[1170, 660], [1200, 961], [1440, 900], [1920, 1080], [900, 650]]) {
    const { box, scale } = desktopStage(width, height);
    const centre = centerScale(scale, width);
    for (const runs of [2, 3]) {
      const card = runCardHeight(box.height, runs, scale, centre);
      const band = box.height - scale * 148 - 12;
      assert.ok(runs * (card + 12) * centre <= band + 1, `${width}x${height} x${runs}: ${card} px cards in a ${band} px band`);
      assert.ok(card >= 24 && card <= 84, String(card));
    }
  }
  assert.equal(runCardHeight(120, 3, 1, 1), 24, 'never smaller than a readable card');
  assert.equal(runCardHeight(2000, 2, 1, 1), 84, 'never larger than a single board card');
});

const board = { left: 400, top: 300, right: 800, bottom: 420 };
const pot = { left: 530, top: 250, right: 670, bottom: 280 };
const centre = { x: 600, y: 360 };

test('a bet from the seat above the board backs up off the cards and steps right of the pot label', () => {
  const bet = { left: 572, top: 285, right: 628, bottom: 337 };
  const step = centreStep(bet, board, pot, centre);
  assert.deepEqual(step, { dx: 104, dy: -43 });
  const placed = { left: bet.left + step.dx, right: bet.right + step.dx, top: bet.top + step.dy, bottom: bet.bottom + step.dy };
  assert.ok(placed.bottom <= board.top - 6, 'above the board');
  assert.ok(placed.left >= pot.right + 6, 'beside the pot label');
});

test('a bet from a seat beside the board steps sideways, toward its own seat', () => {
  assert.deepEqual(centreStep({ left: 380, top: 340, right: 436, bottom: 392 }, board, pot, centre), { dx: -42, dy: 0 });
  assert.deepEqual(centreStep({ left: 770, top: 340, right: 826, bottom: 392 }, board, pot, centre), { dx: 36, dy: 0 });
});

test('a bet that steps off the board into the pot label beside it goes round the label, not back onto the board', () => {
  // The pot label of a wide desktop table sits 26 px right of the board: a 56 px bet cannot stand between them.
  const potBeside = { left: 826, top: 330, right: 926, bottom: 390 };
  const bet = { left: 780, top: 334, right: 836, bottom: 386 };
  const step = centreStep(bet, board, potBeside, centre);
  const placed = { left: bet.left + step.dx, right: bet.right + step.dx, top: bet.top + step.dy, bottom: bet.bottom + step.dy };
  assert.deepEqual(step, { dx: 152, dy: 0 });
  assert.ok(placed.left >= potBeside.right + 6, 'right of the pot label');
  assert.ok(placed.left >= board.right + 6, 'and off the board');
});

test('a table that turns compact drops the steps measured for the larger table', () => {
  const marker = () => {
    const set = new Map([['--centre-dx', '12px'], ['--centre-dy', '-8px']]);
    return { dataset: { centreDx: '12', centreDy: '-8', seat: '3' }, style: { removeProperty: (name) => set.delete(name) }, set };
  };
  const markers = [marker(), marker()];
  let asked = '';
  clearMarkers({ querySelectorAll: (selector) => { asked = selector; return markers; } });
  assert.match(asked, /\.table-bet, \.blind-marker, \.dealer-btn/);
  for (const node of markers) {
    assert.equal(node.set.size, 0);
    assert.deepEqual(node.dataset, { seat: '3' });
  }
  const page = read('src/pages/TablePage.tsx');
  assert.match(page, /placeMarkers\(el\);\s*\} else clearMarkers\(el\);/);
});

test('leaving a table in the lobby window returns to the lobby and leaves that window open', () => {
  // Table windows are children of the window that opened them: closing the lobby window would close them all.
  const page = read('src/pages/TablePage.tsx');
  assert.match(page, /const closeWindow = \(\) => \{\s*if \(me && !observing\) setConfirmLeave\(true\);\s*else if \(openedByAnotherWindow\(\)\) desktopWindow\(\)\?\.close\?\.\(\);\s*else navigate\('\/'\);\s*\};/,
    'the close button of a table watched in the lobby window goes back to the lobby too');
  assert.match(page, /if \(openedByAnotherWindow\(\)\) window\.setTimeout\(\(\) => window\.close\(\), LEAVE_SEND_MS\);\s*(\/\/[^\n]*\n\s*)*else navigate\('\/'\);/);
  assert.doesNotMatch(page, /closeRequested/);
});

test('a bet from below the board steps down, and one that covers nothing stays where it is', () => {
  assert.deepEqual(centreStep({ left: 572, top: 400, right: 628, bottom: 452 }, board, pot, centre), { dx: 0, dy: 26 });
  assert.deepEqual(centreStep({ left: 200, top: 340, right: 256, bottom: 392 }, board, pot, centre), { dx: 0, dy: 0 });
  assert.deepEqual(centreStep({ left: 572, top: 285, right: 628, bottom: 337 }, null, null, centre), { dx: 0, dy: 0 });
});

test('the dealer disc left of the middle steps left of the pot label, and a placed marker stays put', () => {
  const disc = { left: 540, top: 252, right: 566, bottom: 277 };
  const step = centreStep(disc, null, pot, centre);
  assert.deepEqual(step, { dx: -42, dy: 0 });
  const placed = { left: disc.left + step.dx, right: disc.right + step.dx, top: disc.top, bottom: disc.bottom };
  assert.deepEqual(centreStep(placed, null, pot, centre), { dx: 0, dy: 0 });
});

test('the box around the board is the box around its cards', () => {
  assert.equal(bounds([]), null);
  assert.deepEqual(bounds([{ left: 10, top: 20, right: 40, bottom: 60 }, { left: 50, top: 18, right: 80, bottom: 58 }]), { left: 10, top: 18, right: 80, bottom: 60 });
});

test('the table window can be dragged by its bar and shows close, minimize and zoom', () => {
  const css = read('src/table-desktop-pro.css');
  assert.match(css, /body\.electron \.table-topbar \{[^}]*-webkit-app-region: drag/);
  assert.match(css, /body\.electron \.table-topbar :is\([^)]*button[^)]*\)[^{]*\{[^}]*-webkit-app-region: no-drag/);
  const page = read('src/pages/TablePage.tsx');
  assert.match(page, /<WindowControls onClose=\{closeWindow\} \/>/);
  const controls = read('src/components/WindowControls.tsx');
  for (const label of ['Close', 'Minimize', 'Zoom']) assert.ok(controls.includes(label), label);
  const entry = read('src/main.tsx');
  const sheets = [...entry.matchAll(/^import '\.\/([^']+\.css)';$/gm)].map((match) => match[1]);
  const at = (name) => sheets.indexOf(name);
  for (const older of ['table-desktop.css', 'table-multiboard.css', 'table-emerald-assets.css', 'card-polish.css']) {
    assert.ok(at('table-desktop-pro.css') > at(older), `the desktop table rules load after ${older}`);
  }
  assert.ok(at('table-desktop-pro.css') < at('brand-colors.css'), 'the brand colours and the phone layer still load last');
});

test('the table offers Tile and Cascade and tells the desktop app when it is your turn', () => {
  const page = read('src/pages/TablePage.tsx');
  assert.match(page, /arrangeTables\('tile'\)/);
  assert.match(page, /arrangeTables\('cascade'\)/);
  // A table that lost its connection stops asking for the player: its last state may be out of date.
  // After a reconnect it still holds that state until the server answers, so it waits for a state from
  // the connection that is open now: the turn may have passed during the outage.
  assert.match(page, /ws\.onopen = \(\) => \{\s*if \(wsRef\.current !== ws\) return;\s*setStateIsCurrent\(false\);\s*setConnected\(true\);/);
  assert.match(page, /setState\(s\);\s*setStateIsCurrent\(true\);/);
  assert.equal(page.match(/setStateIsCurrent\(true\)/g).length, 1, 'only a table state from the server makes it current');
  assert.match(page, /const needsPlayer = myTurn && connected && stateIsCurrent;\s*useEffect\(\(\) => \{\s*reportTableTurn\(needsPlayer\);\s*return \(\) => \{ if \(needsPlayer\) reportTableTurn\(false\); \};\s*\}, \[needsPlayer\]\);/);
  const preload = read('electron/preload.cjs');
  assert.match(preload, /arrange: \(mode\) => ipcRenderer\.invoke\('win:arrange', mode\)/);
  assert.match(preload, /tableTurn: \(acting\) => ipcRenderer\.invoke\('table:turn', acting === true\)/);
});

const { fitRunBoards } = await import('../src/game/placeRunBoards.ts');
const felt = { left: 100, top: 100, right: 1100, bottom: 560 };
const topPlate = { left: 524, top: 60, right: 676, bottom: 170 };
const heroCards = { left: 498, top: 440, right: 702, bottom: 560 };
const boardsBox = (fit, runs, scale = 1) => {
  const width = (22 + 5 * 0.71 * fit.card + 16) * scale;
  const height = (runs * (fit.card + 10) + (fit.potBeside ? 0 : 32)) * scale;
  return { left: 600 - width / 2, right: 600 + width / 2, top: felt.top + fit.top, bottom: felt.top + fit.top + height };
};
const touches = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

test('two boards on a roomy table are drawn at full size with the pot beside them', () => {
  const fit = fitRunBoards(felt, [topPlate, heroCards], 2, 1);
  assert.equal(fit.card, 84);
  assert.equal(fit.potBeside, true);
  const box = boardsBox(fit, 2);
  assert.ok(box.top >= topPlate.bottom + 6 && box.bottom <= heroCards.top - 6, JSON.stringify(box));
});

test('three boards shrink until they fit between the top seat and your cards', () => {
  const fit = fitRunBoards(felt, [topPlate, heroCards], 3, 1);
  assert.ok(fit.card < 84 && fit.card >= 24, String(fit.card));
  const box = boardsBox(fit, 3);
  assert.ok(box.top >= topPlate.bottom + 6 && box.bottom <= heroCards.top - 6, JSON.stringify(box));
  const larger = boardsBox({ ...fit, card: fit.card + 2 }, 3);
  assert.ok(larger.bottom - larger.top > heroCards.top - topPlate.bottom - 12, 'the next size up would not fit');
});

test('on a narrow table the boards stay off the side seats and the pot takes its own line', () => {
  const narrow = { left: 80, top: 145, right: 520, bottom: 384 };
  const seats = [
    { left: 252, top: 110, right: 348, bottom: 196 }, { left: 252, top: 330, right: 348, bottom: 420 },
    { left: 83, top: 160, right: 173, bottom: 250 }, { left: 427, top: 160, right: 517, bottom: 250 },
    { left: 60, top: 290, right: 150, bottom: 380 }, { left: 450, top: 290, right: 540, bottom: 380 },
  ];
  const fit = fitRunBoards(narrow, seats, 2, 1);
  assert.equal(fit.potBeside, false, 'no room beside the boards');
  const width = 22 + 5 * 0.71 * fit.card + 16;
  const height = 2 * (fit.card + 10) + 32;
  const box = { left: 300 - width / 2, right: 300 + width / 2, top: narrow.top + fit.top, bottom: narrow.top + fit.top + height };
  for (const seat of seats) assert.ok(!touches(box, seat), `boards ${JSON.stringify(box)} cover seat ${JSON.stringify(seat)}`);
});

test('with no room at all the boards are drawn at the smallest readable size', () => {
  const tiny = { left: 0, top: 0, right: 300, bottom: 80 };
  assert.equal(fitRunBoards(tiny, [{ left: 100, top: 0, right: 200, bottom: 40 }, { left: 100, top: 50, right: 200, bottom: 80 }], 3, 1).card, 24);
});

test('a hand run several times is measured on desktop tables only, before the bets and the dealer disc', () => {
  const page = read('src/pages/TablePage.tsx');
  assert.match(page, /if \(stage\.mode === 'wide' && stage\.desktop && !stage\.compact\) \{\s+placeRunBoards\(el, [^;]+\);\s+placeDealerButton\(el\);\s+placeMarkers\(el\);\s+\} else clearMarkers\(el\);\s+place\(\);/);
  assert.match(read('src/game/placeDealerButton.ts'), /left: r\.left - \(aside \|\| 0\)/, 'the disc is measured against the board from its home spot');
  const fitter = read('src/game/placeRunBoards.ts');
  assert.match(fitter, /if \(!again && centre\.dataset\.runFit === fitted\) return;/, 'the boards stay put while a hand is paid');
});

test('the desktop styles follow the table\'s own desktop flag, not what the browser says about its pointer', () => {
  // A machine that reports no mouse (a remote session, a build server) still runs the desktop app: the layout
  // code and the stylesheet must agree there, so both read one flag.
  const css = read('src/table-desktop-pro.css');
  assert.doesNotMatch(css, /hover:\s*hover|pointer:\s*fine/, 'no rule asks the browser about its pointer');
  assert.match(read('src/pages/TablePage.tsx'), /\$\{stage\.desktop \? ' stage-desktop' : ''\}/, 'the stage says when it is a desktop table');
  const queries = css.split('@media').slice(1).map((block) => block.slice(0, block.indexOf('\n}') + 2));
  const wide = queries.filter((block) => /^ \(min-width: (501|901)px\) \{/.test(block));
  assert.equal(wide.length, 3);
  for (const block of wide) {
    const rules = block.split('\n').filter((line) => line.trim().startsWith('.table-screen') && !line.includes('.table-arrange-btn'));
    assert.ok(rules.length > 0);
    for (const rule of rules) assert.ok(rule.includes('.stage-desktop'), `only a desktop table takes this rule: ${rule.trim().slice(0, 90)}`);
  }
});
