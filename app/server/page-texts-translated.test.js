// Texts found still in English on the lobby, Casino, My Page, prop bets and hand history (December 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.join(import.meta.dirname, '../src');
const read = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');
const provider = read('lib/i18n.tsx');
const LANGUAGES = [...provider.matchAll(/code: '([a-z-]+)'/g)].map((match) => match[1]).filter((code) => code !== 'en');
const page = (lang) => JSON.parse(read(`lib/i18n-pages/${lang}.json`));

test('every language translates the same page texts and keeps their numbers', () => {
  assert.deepEqual(fs.readdirSync(path.join(SRC, 'lib/i18n-pages')).sort(), LANGUAGES.map((lang) => `${lang}.json`).sort());
  const reference = Object.keys(page('ro'));
  assert.ok(reference.length >= 70);
  for (const lang of LANGUAGES) {
    const entries = page(lang);
    assert.deepEqual(Object.keys(entries), reference, lang);
    for (const [english, translated] of Object.entries(entries)) {
      assert.ok(translated.trim(), `${lang} has no text for "${english}"`);
      assert.equal((translated.match(/\{n\}|\d+/g) || []).join(), (english.match(/\{n\}|\d+/g) || []).join(), `${lang} changes a number in "${english}"`);
    }
  }
});

test('the page loads only the language in use', () => {
  assert.match(provider, /PAGE_DICTIONARIES\[`\.\/i18n-pages\/\$\{lang\}\.json`\]/);
});

test('a bot count is one text, so a language never gets an English plural', () => {
  for (const file of ['components/mobile/MobileTableRows.tsx', 'components/LobbyGroupRows.tsx']) {
    assert.doesNotMatch(read(file), /bot\{t\.bots === 1/, file);
  }
});

test('a table with only bots says it waits for a player', () => {
  const page = read('pages/TablePage.tsx');
  const text = page.match(/botsWaiting && !shownNotice \? '([^']+)'/)?.[1];
  assert.match(page, /const botsWaiting = state\?\.street === 'idle' && atTable\.length >= 2 && atTable\.every\(\(p\) => p\.isBot\);/);
  assert.ok(JSON.parse(read('lib/i18n-pages/ro.json'))[text], 'the text is translated');
});
