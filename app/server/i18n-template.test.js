// On 2026-12-06 about 15 strings stayed English in every language because they carry numbers
// ("50,00 Play Money", "Ends in 25 days"). Dictionary keys may now use {n} per number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lookupTranslation } from '../src/lib/i18nTemplate.ts';

const dict = {
  Cashier: { en: 'Cashier', ro: 'Casierie' },
  '{n} Play Money': { en: '{n} Play Money', ro: '{n} jetoane gratuite' },
  'Ends in {n} days': { en: 'Ends in {n} days', ro: 'Se încheie în {n} zile' },
  '{n} to {n} Play Money a day': { en: '{n} to {n} Play Money a day', ro: 'Între {n} și {n} jetoane gratuite pe zi' },
  'Broken {n}': { en: 'Broken {n}', ro: 'Stricat' },
};

test('an exact entry wins over a template', () => {
  assert.equal(lookupTranslation(dict, 'Cashier', 'ro'), 'Casierie');
});

test('numbers fill the translated template in order, keeping their locale format', () => {
  assert.equal(lookupTranslation(dict, '10.000,00 Play Money', 'ro'), '10.000,00 jetoane gratuite');
  assert.equal(lookupTranslation(dict, 'Ends in 25 days', 'ro'), 'Se încheie în 25 zile');
  assert.equal(lookupTranslation(dict, '5 to 52.50 Play Money a day', 'ro'), 'Între 5 și 52.50 jetoane gratuite pe zi');
});

test('English finds the template too, so the translator knows the text', () => {
  assert.equal(lookupTranslation(dict, '1,990,334.10 Play Money', 'en'), '1,990,334.10 Play Money');
});

test('unknown text, a missing language or a template that drops a number gives nothing', () => {
  assert.equal(lookupTranslation(dict, 'NLH Bronze 04', 'ro'), undefined);
  assert.equal(lookupTranslation(dict, '50 Play Money', 'de'), undefined);
  assert.equal(lookupTranslation(dict, 'Broken 7', 'ro'), undefined);
  assert.equal(lookupTranslation(null, 'Cashier', 'ro'), undefined);
});

test('the page translator uses the template lookup', () => {
  const i18n = readFileSync(new URL('../src/lib/i18n.tsx', import.meta.url), 'utf8');
  assert.match(i18n, /import \{ lookupTranslation \} from '\.\/i18nTemplate';/);
  assert.match(i18n, /const translated = lookupTranslation\(dictionary, trimmed, langRef\.current\);/);
});
