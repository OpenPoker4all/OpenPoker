// Play pages in every language (December 2026): the table, lobby, Tournaments, profile and
// promotions text has a translation in each of the 29 other languages. It is kept one file per
// language, so a player downloads only the language they use.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { languageEntries, lookupTranslation, mergeDictionaries } from '../src/lib/i18nTemplate.ts';

const LIB = path.join(import.meta.dirname, '../src/lib');
const PLAY = path.join(LIB, 'i18n-play');
const provider = fs.readFileSync(path.join(LIB, 'i18n.tsx'), 'utf8');
const LANGUAGES = [...provider.matchAll(/code: '([a-z-]+)'/g)].map((match) => match[1]).filter((code) => code !== 'en');
const LANGUAGE_FILE_LIMIT_BYTES = 150_000;
const read = (lang) => JSON.parse(fs.readFileSync(path.join(PLAY, `${lang}.json`), 'utf8'));
const numbers = (text) => (text.match(/\d+/g) || []).join(' ');
const placeholders = (text) => (text.match(/\{n\}/g) || []).length;

test('every language other than English has its own play dictionary', () => {
  assert.equal(LANGUAGES.length, 29);
  assert.deepEqual(fs.readdirSync(PLAY).sort(), LANGUAGES.map((lang) => `${lang}.json`).sort());
});

test('every language translates the same text, keeps its numbers and leaves nothing empty', () => {
  const reference = Object.keys(read('ro')).sort();
  assert.ok(reference.length >= 800, `only ${reference.length} entries`);
  for (const lang of LANGUAGES) {
    const entries = read(lang);
    assert.deepEqual(Object.keys(entries).sort(), reference, `${lang} translates a different set of text`);
    for (const [english, translated] of Object.entries(entries)) {
      assert.ok(typeof translated === 'string' && translated.trim(), `${lang} has no text for "${english}"`);
      assert.ok(!/[\n\t]/.test(translated), `${lang} breaks the line in "${english}"`);
      assert.equal(numbers(translated), numbers(english), `${lang} changes a number in "${english}"`);
      assert.equal(placeholders(translated), placeholders(english), `${lang} loses a number slot in "${english}"`);
    }
  }
});

test('text the table, the lobby and Tournaments show is translated', () => {
  const shown = ['Seat available.', 'Reset filters', 'Final results', 'Cannot change nickname', 'Choose a valid tournament start time', 'Auto-straddle'];
  for (const lang of ['ro', 'de', 'ja', 'ar']) {
    const entries = read(lang);
    for (const english of shown) {
      assert.ok(entries[english], `${lang} does not translate "${english}"`);
      assert.notEqual(entries[english], english, `${lang} leaves "${english}" in English`);
    }
  }
});

test('names of files, internal keys, addresses and ambiguous single words stay as they are', () => {
  const keys = Object.keys(read('ro'));
  for (const english of ['Button', 'Main', 'Enter', 'ON', 'OFF', 'for', 'turn', 'help@openplayers.live', 'room_dark.png', 'official-classic-four', '#freeroll']) {
    assert.ok(!keys.includes(english), `"${english}" must not be translated`);
  }
  assert.deepEqual(keys.filter((english) => /[@_]|\.png$|^#/.test(english)), []);
});

test('one language file becomes entries the page translator can use', () => {
  const romanian = languageEntries('ro', { 'Reset filters': 'Resetează filtrele', 'Level {n}': 'Nivelul {n}' });
  assert.deepEqual(romanian['Reset filters'], { en: 'Reset filters', ro: 'Resetează filtrele' });
  const both = mergeDictionaries(romanian, languageEntries('de', { 'Reset filters': 'Filter zurücksetzen' }));
  assert.equal(lookupTranslation(both, 'Reset filters', 'ro'), 'Resetează filtrele');
  assert.equal(lookupTranslation(both, 'Reset filters', 'de'), 'Filter zurücksetzen');
  assert.equal(lookupTranslation(both, 'Level 12', 'ro'), 'Nivelul 12');
  assert.equal(lookupTranslation(both, 'Reset filters', 'en'), 'Reset filters');
});

test('a shared translation is kept where a player-page file translates the same text', () => {
  // A label already on screen must not change when a play file arrives later: the page translator
  // would no longer recognise it and could not restore its English original.
  const shared = { Paid: { en: 'Paid', ro: 'Plătită' } };
  const play = languageEntries('ro', { Paid: 'Plătit', 'Reset filters': 'Resetează filtrele' });
  const dictionary = mergeDictionaries(play, shared);
  assert.equal(lookupTranslation(dictionary, 'Paid', 'ro'), 'Plătită');
  assert.equal(lookupTranslation(dictionary, 'Reset filters', 'ro'), 'Resetează filtrele', 'a text only the play file has is still translated');
  const provider = fs.readFileSync(new URL('../src/lib/i18n.tsx', import.meta.url), 'utf8');
  assert.match(provider, /shared \? mergeDictionaries\(play\.entries, shared\) : null/);
});

test('the page loads only the play dictionary of the language in use, and each stays small', () => {
  assert.match(provider, /import\.meta\.glob<.+>\('\.\/i18n-play\/\*\.json'\)/);
  assert.doesNotMatch(provider, /import\('\.\/i18n-play\//);
  assert.match(provider, /PLAY_DICTIONARIES\[`\.\/i18n-play\/\$\{lang\}\.json`\]/);
  for (const lang of LANGUAGES) {
    const bytes = fs.statSync(path.join(PLAY, `${lang}.json`)).size;
    assert.ok(bytes < LANGUAGE_FILE_LIMIT_BYTES, `${lang}.json is ${bytes} bytes`);
  }
});

test('"Reload" names only the chip top-up at the table, never a button that refreshes data', () => {
  // The page translator works by English text, so two buttons with one label share one translation.
  // "Reload" is translated as adding chips; a data button with that label would say "add chips" too.
  const source = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  assert.match(source('pages/TablePage.tsx'), /\{rebuyOffer \? 'Reload' : 'Add Chips'\}/);
  const admin = source('components/AdminMarketplace.tsx');
  assert.doesNotMatch(admin, />\s*Reload\s*<|'Reload'/);
  assert.match(admin, /\{loading \? 'Loading…' : 'Refresh'\}/);
});

test('names and chat lines at the table are never run through the page translator', () => {
  // The translator matches whole text nodes, so a nickname or a chat line that equals a dictionary
  // text ("Friend", "Check") would be shown translated. Marked text is left as the person typed it.
  const source = (file) => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
  const scanner = source('lib/i18n.tsx');
  assert.match(scanner, /const skipped = \(el: Element\) => SKIP_TAGS\.has\(el\.tagName\) \|\| el\.getAttribute\('translate'\) === 'no';/);
  assert.match(scanner, /if \(skipped\(e2\)\) \{ n = afterSubtree\(walker\); continue; \}/, 'a skipped subtree does not end the walk');
  assert.doesNotMatch(scanner, /n = walker\.nextSibling\(\); continue;/, 'the next sibling alone ends the walk at a last child');
  assert.equal((scanner.match(/closest\(SKIP_SELECTOR\)/g) || []).length, 2, 'changes inside marked text are ignored too');
  const chat = source('components/table/TableChat.tsx');
  assert.match(chat, /const translate = typedByPlayer\(line\) \? 'no' : undefined;/);
  assert.match(chat, /className=\{`tchat-nick tchat-\$\{role\}`\} translate=\{translate\}>\{line\.nick\}/);
  assert.match(chat, /className="tchat-text" translate=\{translate\}>\{line\.text\}/);
  const table = source('pages/TablePage.tsx');
  assert.match(table, /className="nm-text" translate="no">\{seatNick\(p\.nick\)\}/);
  assert.match(table, /className="win-nick" translate="no">\{winFx\.nick\}/);
  assert.match(source('components/table/CashDropBanner.tsx'), /className="cashdrop-nick" translate="no"/);
  assert.match(source('components/table/DailyLeaderboardRibbon.tsx'), /className="nick" translate="no"/);
});

test('the dealer keeps its translated name in the chat; players keep the names and words they typed', async () => {
  const { typedByPlayer, chatLineFrom } = await import('../src/lib/tableChat.ts');
  const dealer = chatLineFrom({ id: 1, kind: 'dealer', message: 'New hand' });
  assert.equal(dealer.nick, 'Dealer');
  assert.equal(typedByPlayer(dealer), false, '"Dealer" is the app\'s own label and follows the language');
  assert.equal(typedByPlayer(chatLineFrom({ id: 2, userId: 7, nick: 'Dealer', message: 'Check' })), true, 'a player named Dealer is still a player');
  assert.equal(typedByPlayer({ kind: 'reaction' }), true);
  const shared = JSON.parse(fs.readFileSync(new URL('../src/lib/i18n-dict.json', import.meta.url), 'utf8'));
  assert.equal(shared.Dealer.de, 'Geber');
});
