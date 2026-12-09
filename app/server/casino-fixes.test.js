// Casino fixes: counts come from the slot catalogue, the hero uses full-width art, and the
// access banner has a one-line version for desktop.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gamesLabel, hubGameCount, numberWord, slotsWording } from '../src/lib/casinoHub.ts';
import { casinoAccess } from '../src/lib/casinoAccess.ts';
import { accountIdentity } from '../src/lib/accountHub.ts';
import { slotCatalog } from './slots.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('the Slots card counts as every slot in the catalogue', () => {
  const slots = slotCatalog().length;
  assert.equal(hubGameCount(['slots'], slots), slots);
  assert.equal(hubGameCount(['slots', 'crash', 'roulette'], slots), slots + 2);
  assert.equal(gamesLabel(hubGameCount(['slots'], slots)), `${slots} games`);
});

test('before the catalogue loads the Slots card counts once', () => {
  assert.equal(hubGameCount(['slots', 'crash'], null), 2);
  assert.equal(gamesLabel(1), '1 game');
});

test('the slot wording follows the catalogue size', () => {
  const slots = slotCatalog().length;
  const word = numberWord(slots);
  assert.deepEqual(slotsWording(slots), { desc: `${word} OpenPlayers Originals`, title: `${word} slots. One floor.` });
  assert.equal(slotsWording(1).title, 'One slot. One floor.');
  assert.equal(numberWord(14), '14');
  assert.doesNotMatch(slotsWording(null).title, /\d|Six/);
});

test('no page hard-codes the number of slots any more', () => {
  for (const rel of ['src/pages/Casino.tsx', 'src/components/mobile/MobileCasino.tsx']) {
    assert.doesNotMatch(read(rel), /Six slots|Six OpenPlayers/, rel);
  }
  const casino = read('src/pages/Casino.tsx');
  assert.match(casino, /loadSlotGames\(\)/);
  assert.match(casino, /hubGameCount\(items\.map/);
  assert.match(casino, /hubGameCount\(shown\.map/);
});

test('the hero slides use full-size scene art with a blurred backdrop', () => {
  const casino = read('src/pages/Casino.tsx');
  assert.doesNotMatch(casino, /art: '\/assets\/slots\/[a-z-]+\.svg'/);
  assert.match(casino, /className="casino-hero-backdrop"/);
  for (const file of ['casino-games/casino-slots.webp', 'casino-games/casino-crash.webp', 'creatives/foryou-freebie.webp']) {
    assert.ok(fs.existsSync(path.join(root, 'public/assets/ui', file)), file);
  }
  const css = read('src/desktop-casino-fixes.css');
  assert.match(css, /@media \(min-width: 761px\)/);
  assert.match(css, /mask-image/);
  assert.match(read('src/main.tsx'), /import '\.\/desktop-casino-fixes\.css';/);
});

test('every banner has a short line for the one-line desktop banner', () => {
  const guest = { id: 7, is_guest: true };
  for (const user of [null, guest]) {
    const view = casinoAccess(user, accountIdentity(user));
    assert.ok(view.line.length > 0 && view.line.length <= 70, view.line);
    assert.ok(view.copy.length > view.line.length);
  }
  const banner = read('src/components/CasinoAccessBanner.tsx');
  assert.match(banner, /className="ca-line" title=\{access\.copy\}/);
  assert.match(read('src/desktop-casino-fixes.css'), /\.ca-full \{ display: none; \}/);
});
