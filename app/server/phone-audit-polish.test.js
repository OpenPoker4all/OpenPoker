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
  // The top bar still reads meta.online; it shows the figure only from the threshold in lib/onlineCount.ts up.
  assert.match(read('../src/components/mobile/MobileTopBar.tsx'), /const onlineShown = shownOnline\(meta\?\.online\);/);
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

test('squeeze: for a moment after it closes the action bar ignores taps, so Open never lands on Raise', () => {
  const page = read('../src/pages/TablePage.tsx');
  assert.match(page, /const SQUEEZE_SETTLE_MS = 450;/);
  assert.match(page, /\(squeezing \? ' squeeze-lock' : squeezeSettling \? ' squeeze-settle' : ''\)/);
  assert.match(page, /if \(!squeezing && was\) setSqueezeSettling\(true\);/, 'only a squeeze that just closed arms the guard');
  assert.match(page, /if \(!squeezeSettling\) return;\n    const t = window\.setTimeout\(\(\) => setSqueezeSettling\(false\), SQUEEZE_SETTLE_MS\);/, 'the guard always times out');
  assert.match(read('../src/styles.css'), /\.action-bar\.squeeze-settle, \.action-bar\.squeeze-settle \* \{ pointer-events: none !important; \}/);
});

test('dealer disc steps above or below the board, whichever is shorter, and never moves when clear', async () => {
  const { dealerBoardShift } = await import('../src/game/placeDealerButton.ts');
  const cards = [{ left: 50, right: 90, top: 222, bottom: 278 }, { left: 92, right: 132, top: 221, bottom: 278 }];
  assert.equal(dealerBoardShift({ left: 100, right: 126, top: 300, bottom: 325 }, cards), 0);
  assert.equal(dealerBoardShift({ left: 64, right: 90, top: 240, bottom: 265 }, cards), 42, 'down: 278 + 4 - 240');
  assert.equal(dealerBoardShift({ left: 64, right: 90, top: 210, bottom: 235 }, cards), -18, 'up: 221 - 4 - 235');
  const page = read('../src/pages/TablePage.tsx');
  assert.match(page, /'--dealer-dy': `\$\{dealerShift\}px`/);
  assert.match(page, /const place = \(\) => \{ setDealerShift\(placeDealerButton\(el\)\); placeShownCards\(el\); \};/, 'shown cards are laid out after the disc moved');
  assert.match(read('../src/styles.css'), /\.dealer-btn \{ translate: 0 var\(--dealer-dy, 0px\); \}/);
});

test('phone: your win plaque stands right of your hand, and the open chat log ends below the board', () => {
  const css = read('../src/table-phone-layout.css');
  assert.match(css, /\.stage-portrait \.seat\.me \.win-amount \{\n  left: calc\(100% \+ 14px\); right: auto; top: 34%; margin: 0;/);
  assert.match(css, /\.tchat-log\.chat-log \{ min-height: 56px; max-height: clamp\(56px, calc\(51dvh - 218px\), 210px\); \}/);
});

test('all-in showdown: once the pot is paid only winning hands stay face up', async () => {
  const { mucksAfterPayout, MUCK_AFTER_PAYOUT_MS } = await import('../src/game/showdown.ts');
  assert.equal(mucksAfterPayout({ reveal: true, winAmount: 0 }), true, 'a losing all-in hand is mucked');
  assert.equal(mucksAfterPayout({ reveal: true, winAmount: 150 }), false, 'a winner, or each player of a split pot, keeps the cards up');
  assert.equal(mucksAfterPayout({ isMe: true, reveal: true, winAmount: 0 }), false, 'your own cards stay with you');
  assert.equal(mucksAfterPayout({ folded: true, reveal: true }), false, 'cards shown by choice after folding are not the all-in reveal');
  assert.equal(mucksAfterPayout({ reveal: false }), false, 'a hand never shown has nothing to muck');
  assert.ok(MUCK_AFTER_PAYOUT_MS > 0);
  const page = read('../src/pages/TablePage.tsx');
  assert.match(page, /\(losersMucked && mucksAfterPayout\(p\) \? ' mucked' : ''\)/);
  assert.match(page, /window\.setTimeout\(\(\) => setMuckedHand\(hand\), MUCK_AFTER_PAYOUT_MS\)/, 'mucking waits for the payout release');
  assert.match(read('../src/table-show-card.css'), /\.seat \.cards\.mucked \{ animation: muck-away/);
});

test('phone squeeze: View my cards fits a responsive gold touch target', () => {
  const css = read('../src/table-phone-layout.css');
  assert.match(css, /\.cardSqueeze\[data-cards\] \.squeezeOpen \{\n  background: linear-gradient\(#f6d77a, #d7a531\) !important; color: #1d1608 !important;/);
  assert.match(css, /width: min\(154px, 42vw\);\n  height: 48px;/);
  assert.match(read('../src/game/squeeze.ts'), /button.textContent = 'View my cards'/);
});

test('phone home: full-width Bad Beat Jackpot bar, single top-bar online counter, and raised nav clearance', () => {
  const css = read('../src/phone-shell.css');
  assert.match(css, /\.p-jackpot\s*\{[^}]*width:\s*calc\(100% - 24px\);\s*box-sizing:\s*border-box;/);
  assert.match(css, /@media \(max-width: 430px\)[\s\S]*\.p-jackpot\s*\{\s*width:\s*calc\(100% - 20px\);\s*\}/);
  assert.match(css, /\.phome\s*\{[^}]*padding:\s*10px 0 calc\(96px \+ env\(safe-area-inset-bottom, 0px\)\);/);

  const home = read('../src/components/mobile/MobileHome.tsx');
  assert.doesNotMatch(home, /className="p-online"/, 'MobileHome must not duplicate the top bar online counter');
  const topBar = read('../src/components/mobile/MobileTopBar.tsx');
  assert.match(topBar, /className="p-online"/);
});

test('flip spectator: primary action buttons (.btn-primary) have styled button chrome, not bare text', () => {
  const styles = read('../src/styles.css');
  assert.match(styles, /\.btn-primary\s*\{[^}]*linear-gradient\(#c92433,\s*#94121d\)[^}]*color:\s*#fff;/);

  const flipCss = read('../src/pages/flip-stage.css');
  assert.match(flipCss, /\.flip-stage-card \[aria-label="Between flights"\] \.btn-primary/);
  assert.match(flipCss, /\.flip-stage-card > \.btn/);
});

test('table page defers /vpip fetch until at least one occupied seat is present in room state', () => {
  const tablePage = read('../src/pages/TablePage.tsx');
  assert.match(tablePage, /const hasSeatedPlayers = Boolean\(state\?\.players\?\.some\(\(p\) => !p\.empty\)\);/);
  assert.match(tablePage, /if \(!tableId \|\| !hasSeatedPlayers\) return;/);
  assert.match(tablePage, /\}, \[tableId, vpipHand, hasSeatedPlayers\]\);/);
});

test('cash hero aligns its active promo slide to the selected game tab (including PLO)', () => {
  const hero = read('../src/components/CashHero.tsx');
  assert.match(hero, /activeTab\?: string/);
  assert.match(hero, /setI\(matchingSlide\(activeTab\)\)/);

  const lobby = read('../src/pages/Lobby.tsx');
  assert.match(lobby, /<CashHero[^>]*activeTab=\{gameTab\}/);
});

test('lobby playRouteTab maps shortdeck and omaha deep-link aliases onto MOBILE_GAMES keys', () => {
  const lobby = read('../src/pages/Lobby.tsx');
  assert.match(lobby, /shortdeck:\s*'short'/);
  assert.match(lobby, /omaha:\s*'plo'/);
  assert.match(lobby, /PLAY_ROUTE_ALIASES\[raw\]/);
});

test('cash hero maps AoF and Short Deck slides with unique keys', () => {
  const hero = read('../src/components/CashHero.tsx');
  assert.match(hero, /SLIDE_TABS = \['holdem', 'plo', 'aof', 'short', 'holdem'\]/);
  assert.match(hero, /\/assets\/ui\/promos\/promo-allin\.webp/);
  assert.match(hero, /title:\s*'Short Deck'/);
  assert.doesNotMatch(hero, /key=\{s\.art\}/);
});

test('spin copy matches the 20,000x top multiplier in mobile lobby and home cards', () => {
  const mobileLobby = read('../src/lib/mobileLobby.ts');
  const homeContent = read('../src/lib/homeContent.ts');
  assert.match(mobileLobby, /Up to 20,000x/);
  assert.doesNotMatch(mobileLobby, /12,000x/);
  assert.match(homeContent, /up to 20,000x/);
  assert.doesNotMatch(homeContent, /12,000x/);
});

test('version gate uses OpenPlayers branding, observes committed navigation, and rechecks safe route after fetch', () => {
  const gate = read('../src/components/VersionGate.tsx');
  const store = read('../src/lib/store.tsx');
  assert.match(gate, /Open<b>Players<\/b>/);
  assert.doesNotMatch(gate, /Dan<b>GG<\/b>/);
  assert.match(store, /openplayers:navigate/);
  assert.match(gate, /function isTableRoute\(\): boolean/);
  assert.match(gate, /addEventListener\('openplayers:navigate', checkSafeRoute\)/);
  assert.match(gate, /addEventListener\('hashchange', checkSafeRoute\)/);
  assert.match(gate, /addEventListener\('popstate', checkSafeRoute\)/);
  assert.match(gate, /setInterval\(checkSafeRoute, 300_000\)/);
  assert.match(gate, /if \(deferOnTable && isTableRoute\(\)\)/);
});

test('rewards and pass missions sync initialTab when navigating across shared routes', () => {
  const rewards = read('../src/pages/Rewards.tsx');
  const passMissions = read('../src/components/rewards/PassMissions.tsx');
  assert.match(rewards, /useEffect\(\(\) => \{ setSection\(initialTab \? 'pass' : 'level'\); \}, \[initialTab\]\);/);
  assert.match(passMissions, /useEffect\(\(\) => \{ if \(initialTab\) setTab\(asTab\(initialTab\)\); \}, \[initialTab\]\);/);
});

test('spin insurance checkbox renders inline with 18px sizing rather than full-width input', () => {
  const lobby = read('../src/pages/Lobby.tsx');
  const css = read('../src/styles.css');
  assert.match(lobby, /<label className="field-check"><input type="checkbox" checked=\{insuredSpin\}/);
  assert.match(css, /\.field input\[type="checkbox"\], \.field input\[type="radio"\]\s*\{[^}]*width:\s*18px;\s*height:\s*18px;/);
  assert.match(css, /\.field label\.field-check\s*\{[^}]*display:\s*flex;/);
});

test('mobile table rows place the Ante chip on the stakes row so Short Deck pill names do not clip', () => {
  const rows = read('../src/components/mobile/MobileTableRows.tsx');
  const css = read('../src/phone-account.css');
  assert.match(rows, /className="mt-stakes-row"[\s\S]*className="mt-chip mt-ante"/);
  assert.match(css, /\.mt-stakes-row\s*\{[^}]*display:\s*flex;/);
  assert.match(css, /\.mt-chip\.mt-ante\s*\{[^}]*flex:\s*0 0 auto;/);
});

test('phone table toasts sit along the top header bar clear of seat 3', () => {
  const css = read('../src/table-phone-layout.css');
  assert.match(css, /body:has\(\.table-screen\) \.toasts\s*\{\s*top:\s*6px;/);
});

test('PageShell includes mobile back-bar titles for /rewards and /responsible-gaming', () => {
  const shell = read('../src/components/PageShell.tsx');
  assert.match(shell, /'\/rewards':\s*'Rewards'/);
  assert.match(shell, /'\/responsible-gaming':\s*'Responsible gaming'/);
});
