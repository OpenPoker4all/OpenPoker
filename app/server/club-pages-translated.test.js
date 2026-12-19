// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(APP, 'package.json'));
const ts = require('typescript');
const read = (file) => fs.readFileSync(path.join(APP, 'src', file), 'utf8');
const core = JSON.parse(read('lib/i18n-dict.json'));
const screens = JSON.parse(read('lib/i18n-dict-screens.json'));
const clubsRaw = read('lib/i18n-dict-clubs.json');
const clubs = JSON.parse(clubsRaw);
const dictionary = { ...core, ...screens, ...clubs };
const LANGUAGES = Object.keys(dictionary.Previous);

// The pages players see when they find, open and join a club, the sign-in page they are sent to,
// and the free week offer that makes them an Organizer.
const PLAYER_PAGES = ['pages/Organizers.tsx', 'pages/ClubCasinoSite.tsx', 'components/ClubAppInstall.tsx', 'components/ClubCoupons.tsx', 'pages/Login.tsx', 'components/OrganizerFreeWeek.tsx'];

// Stays in English on purpose: payment instructions and fee splits, legal terms (the English wording is
// authoritative), brand names and units, addresses, and the demo-only shortcut.
const ENGLISH_ONLY = [
  /USDT/, /^This club uses verified paid entry\./, /^Club Entry terms$/, /^Organizer receives 64¢/, /^Creator allocation/, /^Platform receives 20¢/,
  /^Set \$0 for free requests/, /^Free demo balances have no cash value/, /^Organizer Cash Chips work only/, /^NervixPay service-credit funding/,
  /^You must be 18 or older/, /^Play is for entertainment/, /^We store your nickname/, /^For paid services we store/, /^Contact Support about your data/,
  /^(DansiDanutz|OpenPlayers|PTS|support@dangg\.live|you@example\.com|· build)$/, /^Use demo account/,
];
const ATTRIBUTES = new Set(['placeholder', 'aria-label', 'title', 'alt']);
const MESSAGE_CALL = /^(set\w*(Notice|Error|Message|Status|Hint)|toast|setJoinNotice)$/;
const decode = (text) => text.replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&quot;/g, '"');

/** Where a string literal ends up: shown (JSX child, label attribute, message call) or not (class names, routes, keys, comparisons). */
function literalIsShown(node) {
  for (let child = node, at = node.parent; at; child = at, at = at.parent) {
    if (ts.isJsxAttribute(at)) return ATTRIBUTES.has(at.name.getText());
    if (ts.isCallExpression(at)) {
      // ['Days', 'Hours'].map(...) shows the list; ['approved', 'rejected'].includes(...) only compares it.
      if (child === at.expression) { if (ts.isPropertyAccessExpression(child) && child.name.getText() === 'map') continue; return false; }
      return at.arguments.includes(child) && MESSAGE_CALL.test(at.expression.getText().split('.').pop());
    }
    if (ts.isJsxExpression(at)) {
      if (ts.isJsxAttribute(at.parent)) continue; // aria-label={open ? 'Hide' : 'Show'}
      return ts.isJsxElement(at.parent) || ts.isJsxFragment(at.parent);
    }
    if (ts.isPropertyAssignment(at)) { // toast({ title: '...', body: '...' })
      const call = at.parent?.parent;
      return /^(title|body)$/.test(at.name.getText()) && Boolean(call) && ts.isCallExpression(call) && MESSAGE_CALL.test(call.expression.getText().split('.').pop());
    }
    if (ts.isElementAccessExpression(at) || ts.isTemplateSpan(at) || ts.isTemplateExpression(at)
      || ts.isFunctionLike(at) || ts.isSourceFile(at) || ts.isVariableDeclaration(at) || ts.isReturnStatement(at)) return false;
    // A comparison, or text glued to a number or name ('5 credits' + ' added...'), is not looked up as written.
    if (ts.isBinaryExpression(at) && /^([=!]==?|\+)$/.test(at.operatorToken.getText())) return false;
  }
  return false;
}

/** Text a page shows as it is written: JSX text, labels, and literal messages (not text built from names or amounts). */
function shownText(file) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = new Set();
  const visit = (node) => {
    const raw = ts.isJsxText(node) ? node.text
      : (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && literalIsShown(node) ? node.text : null;
    if (raw !== null) {
      const text = decode(raw).replace(/\s+/g, ' ').trim();
      if (/[A-Za-z]{2}/.test(text)) found.add(text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...found];
}

test('the club pages, the club directory and sign-in are translated into every app language', () => {
  const untranslated = [];
  for (const file of PLAYER_PAGES) {
    for (const text of shownText(file)) {
      if (ENGLISH_ONLY.some((pattern) => pattern.test(text))) continue;
      const entry = dictionary[text] || dictionary[text.replace(/\d+(?:[.,]\d+)*/g, '{n}')];
      const missing = LANGUAGES.filter((lang) => !entry?.[lang]);
      if (missing.length) untranslated.push(`${file}: "${text}" (${missing.length === LANGUAGES.length ? 'no entry' : missing.join(', ')})`);
    }
  }
  assert.deepEqual(untranslated, []);
});

test('a translation keeps its {n} numbers and the arrows and symbols people tap', () => {
  for (const [english, translations] of Object.entries(dictionary)) {
    for (const [lang, text] of Object.entries(translations)) {
      assert.equal((text.match(/\{n\}/g) || []).length, (english.match(/\{n\}/g) || []).length, `${lang}: ${english}`);
      if (/→$/.test(english)) assert.match(text, /→$/, `${lang} keeps the arrow: ${english}`);
    }
  }
});

// Club and Organizer text has its own dictionary, as the screen text has, so each file keeps a size cap.
test('the club dictionary is original, loaded with the others and covers every language', () => {
  assert.ok(Buffer.byteLength(clubsRaw, 'utf8') < 409600, 'club dictionary should stay under 400 KB');
  assert.equal(/com\.nsus|string_table|GGPoker/i.test(clubsRaw), false, 'club dictionary must not contain third-party client strings');
  assert.equal(LANGUAGES.length, 30);
  for (const [key, entry] of Object.entries(clubs)) {
    assert.equal(key in core || key in screens, false, `${key} is already in another dictionary`);
    assert.equal(entry.en, key);
    for (const lang of LANGUAGES) assert.ok(typeof entry[lang] === 'string' && entry[lang].length > 0, `missing ${lang} translation for ${key}`);
  }
  assert.match(read('lib/i18n.tsx'), /import\('\.\/i18n-dict-clubs\.json'\)/);
});
