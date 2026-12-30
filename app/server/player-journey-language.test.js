import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { localeForLanguage } from '../src/lib/appLocale.ts';
import { accountIdentity, QUICK_TILES, PROMO_ROWS, ACCOUNT_ROWS } from '../src/lib/accountHub.ts';
import { languageEntries, lookupTranslation, mergeDictionaries } from '../src/lib/i18nTemplate.ts';

const lib = new URL('../src/lib/', import.meta.url);
const read = file => JSON.parse(readFileSync(new URL(file, lib), 'utf8'));
const languages = readdirSync(new URL('i18n-play/', lib));
const tokens = s => s.match(/\d+|\{n\}/g);
const shared = mergeDictionaries(...['i18n-dict', 'i18n-dict-screens', 'i18n-dict-clubs', 'i18n-dict-onboarding', 'i18n-admin'].map(name => read(name + '.json')));

test('every player can read the entire account menu and promotion descriptions', () => {
  const guest = accountIdentity({ is_guest: true });
  const menu = [...QUICK_TILES, ...PROMO_ROWS, ...ACCOUNT_ROWS].flatMap(row => [row.label, row.sub]).filter(Boolean);
  menu.push(guest.upgradeCopy, guest.signOutLabel, guest.signOutWarning);
  for (const file of languages) {
    const lang = file.slice(0, -5);
    const entries = { ...read('i18n-play/' + file), ...read('i18n-roles/' + file), ...read('i18n-pages/' + file) };
    const dictionary = mergeDictionaries(languageEntries(lang, entries), shared);
    for (const text of menu) assert.ok(lookupTranslation(dictionary, text, lang)?.trim(), lang + ' ' + text);
    for (const text of ['Friends', 'Weekly Missions', 'Daily Rewards', 'Ocean Rewards', 'Recovery code', 'Player Notes']) {
      assert.notEqual(lookupTranslation(dictionary, text, lang) || text, text, lang + ' ' + text);
    }
    const crowd = lookupTranslation(dictionary, '327 at the tables (298 BOT)', lang);
    assert.deepEqual(crowd?.match(/\d+/g), ['327', '298'], lang);
  }
});

test('all player packs preserve amounts, age limits and variable counts', () => {
  assert.deepEqual(readdirSync(new URL('i18n-pages/', lib)).sort(), languages.sort());
  const keys = Object.keys(read('i18n-pages/ro.json')).sort();
  for (const file of languages) {
    const pack = read('i18n-pages/' + file);
    assert.deepEqual(Object.keys(pack).sort(), keys, file);
    for (const [source, target] of Object.entries(pack)) {
      assert.ok(target.trim() && !/[\n\t]/.test(target), file + ' ' + source);
      for (const unit of ['$', '¢', '%', 'USDT']) {
        assert.equal(target.split(unit).length, source.split(unit).length, file + ' ' + source);
      }
      assert.deepEqual(tokens(target), tokens(source), file + ' ' + source);
    }
  }
});

test('Ocean progress preserves the grouping and decimal separators of every language', () => {
  for (const file of languages) {
    const lang = file.slice(0, -5);
    const count = (10000).toLocaleString(localeForLanguage(lang));
    const next = lookupTranslation(shared, 'Earn ' + count + ' more Water Points to become a', lang);
    assert.ok(next?.includes(count) && !next.startsWith('Earn '), lang + ' ' + count);
    assert.ok(lookupTranslation(shared, '0 / ' + count + ' Water Points', lang)?.includes(count), lang);
  }
});

test('Spin prizes, organizer chips and fee increments use the selected number format', () => {
  for (const file of languages) {
    const format = new Intl.NumberFormat(localeForLanguage(file.slice(0, -5)));
    for (const [source, target] of Object.entries(read('i18n-pages/' + file))) {
      for (const [literal, amount] of [['20,000', 20000], ['100,000', 100000], ['$0.25', 0.25]]) {
        if (source.includes(literal)) assert.ok(target.includes(format.format(amount)), file + ' ' + source);
      }
    }
  }
});

test('buyback disclaimers and Club fees explicitly exclude payment guarantees and cash play', () => {
  for (const [file, responsibility, membership] of [
    ['tr.json', 'yapmaz ve garanti etmez', 'satın alınmaz ve gerçek parayla oyun açılmaz'],
    ['uk-ua.json', 'не здійснює цих виплат і не гарантує', 'не купуєте фішок і не отримуєте доступу'],
  ]) {
    const rows = Object.entries(read('i18n-pages/' + file));
    assert.ok(rows.find(([k]) => k.includes('does not execute or guarantee'))?.[1].includes(responsibility), file);
    assert.ok(rows.find(([k]) => k.includes('does not buy chips'))?.[1].includes(membership), file);
  }
});
