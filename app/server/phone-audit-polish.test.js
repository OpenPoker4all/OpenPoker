import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fallbackArt } from '../src/lib/gamingoFallback.ts';
import { withOrganizerNames } from './organizer-chip-routes.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('a Gamingo game without a cover gets a stable monogram and its own hue', () => {
  const a = fallbackArt('kitsune-lanterns', 'Kitsune Lanterns');
  assert.deepEqual(a, fallbackArt('kitsune-lanterns', 'Kitsune Lanterns'));
  assert.equal(a.monogram, 'KL');
  assert.ok(a.hue >= 0 && a.hue < 360);
  assert.equal(fallbackArt('x', 'Plinko').monogram, 'PL');
  assert.equal(fallbackArt('y', '').monogram, '?');
  assert.notEqual(fallbackArt('lucky-pig', 'A').hue, fallbackArt('neon-drift', 'A').hue);
});

test('every Gamingo tile renders the fallback under its cover, and titles take two lines', () => {
  const tsx = read('../src/components/GamingoFreePlay.tsx');
  assert.match(tsx, /<GameArt id=\{g\.id\} title=\{g\.title\} cover=\{g\.cover\}\/>/);
  assert.match(tsx, /className="gg-mono"/);
  const css = read('../src/components/gamingo-free-play.css');
  assert.match(css, /\.gg-grid strong\{[^}]*-webkit-line-clamp:2[^}]*min-height/);
  // The phone shell's `.mc button{color:inherit}` must not wash out the gold Play button's dark text.
  assert.match(css, /\.gg-lobby \.gg-hero-copy button,[^{]*\{[^}]*color:#201724/);
  // The phone shell's `.mc button{color:inherit}` must not wash out the gold Play button's dark text.
  assert.match(css, /\.gg-lobby \.gg-hero-copy button,[^{]*\{[^}]*color:#201724/);
});

test('Cash Chips balances name their club instead of "Organizer #id"', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT); INSERT INTO users VALUES(2,'Gamingo Club')");
  const rows = [{ organizer_id: 2, balance: 500 }, { organizer_id: 9, balance: 1 }];
  assert.deepEqual(withOrganizerNames(db, rows), [
    { organizer_id: 2, balance: 500, organizer_name: 'Gamingo Club' },
    { organizer_id: 9, balance: 1, organizer_name: null },
  ]);
  assert.equal(rows[0].organizer_name, undefined, 'input rows are not mutated');
  assert.deepEqual(withOrganizerNames(null, rows), rows);
  const cashier = read('../src/pages/Cashier.tsx');
  assert.doesNotMatch(cashier, /Organizer #\{/);
  assert.match(cashier, /row\.organizer_name \|\| `Club #\$\{row\.organizer_id\}`/);
});

test('the Cashier shows the Play Money balance once and a styled refresh button', () => {
  const cashier = read('../src/pages/Cashier.tsx');
  assert.equal(cashier.match(/playMoney\(user\?\.balance \?\? 0\)/g).length, 1);
  assert.match(read('../src/components/ClubSettlement.tsx'), /type="button" className="cashier-export".*?>↻ Refresh statement/);
});

test('phone home shows one online figure: the feed reads the same meta.online as the top bar', () => {
  assert.match(read('../src/pages/Lobby.tsx'), /const online = Number\(meta\?\.online\) \|\| data\?\.online \|\| 0;/);
  assert.match(read('../src/components/mobile/MobileTopBar.tsx'), /const online = Number\(meta\?\.online\) \|\| 0;/);
});

test('Organizers on the phone: compact rows and metric labels that never wrap', () => {
  const css = read('../src/organizers.css');
  const phone = css.slice(css.lastIndexOf('@media(max-width:620px)'));
  assert.match(phone, /\.org-card-art\{display:none\}/);
  // account-premium.css sets these labels to 14px as :is(.org-page,.org-modal) .org-metric span, so the phone rule needs .org-page too.
  assert.match(phone, /\.org-page \.org-card \.org-metric span\{[^}]*white-space:nowrap[^}]*font-size:11px/);
  const page = read('../src/pages/Organizers.tsx');
  for (const label of ['members', 'hands/30d', 'top field']) assert.ok(page.includes(`label="${label}"`), label);
  assert.doesNotMatch(phone, /(?<!\.org-card )\.org-metric span\{/, 'the club dialog metrics keep wrapping');
  assert.match(phone, /\.org-hero h1\{[^}]*font-size:30px/);
});

test('phone Cashier: compact header, tab content first, one-line tabs', () => {
  const css = read('../src/cashier.css');
  const phone = css.slice(css.lastIndexOf('@media(max-width:760px)'));
  assert.match(phone, /\.cashier-brand\{display:none\}/);
  assert.match(phone, /\.cashier-body>\.cashier-ledgers\{order:2/);
  assert.match(phone, /\.cashier-tabs button\{[^}]*white-space:nowrap/);
  assert.match(css, /\.cashier-ledgers a\{[^}]*color:#edcb80/);
});
