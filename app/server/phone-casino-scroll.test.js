// SPDX-License-Identifier: AGPL-3.0-only
// Phone Casino: the access banner and the Gamingo lobby scroll inside the casino list, so the whole page scrolls.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('the phone Casino page puts the banner and Gamingo inside the one scroll container', () => {
  assert.match(read('src/pages/Casino.tsx'), /if \(isPhone\) return <MobileShell showBrand><MobileCasino top=\{<><CasinoAccessBanner \/>\{access\.showGamingo && user && <GamingoFreePlay key=\{user\.id\} \/>\}<\/>\} \/><\/MobileShell>;/);
  assert.match(read('src/components/mobile/MobileCasino.tsx'), /<div className="mc">\n\s+\{top\}/);
  assert.match(read('src/phone-shell.css'), /\.mc > \.gg-lobby \{ margin: 14px var\(--ph-pad, 13px\) 22px; \}/);
});

test('the biggest-wins ticker shows Play Money without "$"', () => {
  const ticker = read('src/components/WinnersTicker.tsx');
  assert.match(ticker, /<strong>\{playMoney\(w\.amount\)\}<\/strong>/);
  assert.doesNotMatch(ticker, /\bmoney\(/);
});

test('the phone Organizers page scrolls and starts with the ranking rules folded', () => {
  assert.match(read('src/phone-shell.css'), /\.pshell-body > \.org-page \{ flex: 1 1 auto; min-height: 0; overflow-y: auto;/);
  const page = read('src/pages/Organizers.tsx');
  assert.match(page, /<details className="org-ranking" open=\{!PHONE_WIDTH\}><summary><strong>How ranking works<\/strong><\/summary>/);
  assert.match(page, /const PHONE_WIDTH = typeof window !== 'undefined' && !!window\.matchMedia\?\.\('\(max-width: 760px\)'\)\.matches;/);
});
