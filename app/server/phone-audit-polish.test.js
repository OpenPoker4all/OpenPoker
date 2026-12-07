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

test('phone cash table: live hero cards cover the portrait, plate and flag stay in front', () => {
  const css = read('../src/table-phone-layout.css');
  const live = '.seat.me:not(.folded):has(.cards:not(.squeeze-target-hidden) .card-slot)';
  assert.ok(css.includes(`${live} .cards { margin-bottom: -56px;`), 'cards rest on the plate');
  assert.ok(css.includes(`${live} .avatar-wrap :is(.seat-ring, .face) { opacity: 0; }`), 'no portrait peeking out under the cards');
  assert.match(css, /\.seat\.me\.folded \.cards:not\(:has\(\.card-slot:is\(\.shown, \.will-show, \.pickable\)\)\) \{ display: none; \}/);
  assert.match(css, /\.seat\.me\[class\] > \.plate \{ z-index: 7; \}/);
  assert.match(css, /:not\(\.squeeze-target-hidden\) \{\n    --hole-width: 50px; left: auto; margin-bottom: -56px;/, 'Omaha fans over the portrait too');
  assert.match(css, /\.seat\.me \.avatar-wrap:has\(\.seat-reaction, \.chat-bubble\) \{ z-index: 8; \}/, 'reactions show over the cards');
  assert.match(css, /\.tchat-dock \.tchat-panel \{ left: 146px;/, 'open chat stays clear of the hero seat');
});

test('phone cash table: the emote smiley sits under your plate and sends a reaction', () => {
  const page = read('../src/pages/TablePage.tsx');
  assert.match(page, /\{p\.isMe && !observing && <HeroEmote onReact=\{sendReaction\} \/>\}/);
  const emote = read('../src/components/table/HeroEmote.tsx');
  assert.match(emote, /onClick=\{\(e\) => e\.stopPropagation\(\)\}/, 'tapping it never opens player notes');
  assert.match(emote, /<ReactionPicker onPick=\{onReact\} onClose=\{close\} \/>/);
  const css = read('../src/table-phone-layout.css');
  assert.match(css, /^\.table-screen \.hero-emote \{ display: none; \}/m, 'wider screens keep the dock button');
  assert.match(css, /\.stage-portrait \.seat\.me \.hero-emote \{ display: block; position: absolute; left: 50%; top: 100%;/);
});

test('phone table audit: banners, seat labels and menu read as designed', () => {
  const page = read('../src/pages/TablePage.tsx');
  const css = read('../src/table-phone-layout.css');
  // Waiting for the big blind and Sitting out: one card, title plus quiet line, one-line button.
  assert.match(page, /<b className="sitout-title">Waiting for the big blind<\/b><small>/);
  assert.match(page, /<b className="sitout-title">Sitting out<\/b>/);
  assert.match(css, /\.action-bar \.sitout-row \{\n    display: grid; grid-template-columns: 1fr auto;/);
  // A seat never dealt in has nothing to fold; away beats a stale action.
  assert.match(page, /p\.folded && p\.inHand && !p\.sittingOut && !p\.disconnected && <div className="action-badge fold">/);
  assert.match(css, /\.seat:has\(> \.action-badge\.away\) > \.action-badge:not\(\.away\) \{ display: none; \}/);
  // Omaha hands get no two-card "offsuit" label.
  assert.match(page, /const holeLabel = myCards\.length === 2 \? describeHole\(myCards\) : '';/);
  // Expanded table tools shorten the oval instead of pushing the top seat under the top bar.
  assert.match(css, /:has\(\.tchat-dock\.tools-open\) \.table-stage\.stage-portrait\[class\] \{\n    translate: 0 0; top: 48px !important;/);
  // The menu drops from its button on the left and hides desktop-only items on touch screens.
  assert.match(css, /\.table-screen\[class\] \.table-menu \{\n    left: 8px; right: auto;/);
  assert.match(css, /@media \(pointer: coarse\) \{[^}]*\.menu-desktop-only \{ display: none; \}/);
  assert.match(page, /\{ROOM_BGS\.map\(\(b\) => <option key=\{b\} value=\{b\}>\{ROOM_BG_LABELS\[b\]\}<\/option>\)\}/);
  // Run it: the selected option stays readable on the dark segment art.
  assert.match(read('../src/table-art.css'), /\.topt-seg button\.on \{[^}]*color: #ffe09a;/);
});

test('phone run-it on short screens: the hero hand shrinks so stacked boards stay clear', () => {
  const css = read('../src/table-phone-layout.css');
  const short = css.slice(css.indexOf('and (max-height: 640px) {'));
  assert.match(short, /:has\(\.multi-boards\) \.seat\.me\[class\] \.cards \.pcard\.mini \{ width: 58px; height: 81px; \}/);
  assert.match(short, /\[data-count="6"\]\) \.pcard\.mini \{ height: 64px; \}/);
});
