import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { playMoney } from '../src/lib/tournamentMoney.ts';
import { setAppLanguage, appLocale } from '../src/lib/appLocale.ts';

const lib = new URL('../src/lib/', import.meta.url);
const source = readFileSync(new URL('../components/OrganizerStartChecklist.tsx', lib), 'utf8');
const packs = readdirSync(new URL('i18n-play/', lib)).filter(f => f.endsWith('.json'));
test('checklist distinguishes play balances from service prices in every locale', () => {
  assert.match(source, /playMoney\(user.balance\)/);
  assert.match(source, /usd\(account.balance_cents\)/);
  for (const lang of ['en', ...packs.map(f => f.slice(0,-5))]) {
    setAppLanguage(lang);
    assert.equal(playMoney(7175433), (71754.33).toLocaleString(appLocale(), {minimumFractionDigits:2}));
  }
});
test('all organizer guidance has a translation including owner, error and zero states', () => {
  const keys = [...source.matchAll(/\bt\('([^']+)'\)/g)].map(m => m[1]);
  assert.ok(keys.length >= 16);
  const shared = JSON.parse(readFileSync(new URL('i18n-dict.json', lib)));
  const screens = JSON.parse(readFileSync(new URL('i18n-dict-screens.json', lib)));
  for (const file of packs) {
    const dict = { ...JSON.parse(readFileSync(new URL('i18n-play/' + file, lib))), ...readRoles(file) };
    for (const k of keys) assert.ok(dict[k] || shared[k]?.[file.slice(0,-5)] || screens[k]?.[file.slice(0,-5)], file+' '+k);
  }
});

function readRoles(file) {
  return JSON.parse(readFileSync(new URL('i18n-roles/' + file, lib)));
}

test('role packs preserve numbers, cover the same guidance and distinguish actions', () => {
  const keys = Object.keys(readRoles('ro.json')).sort();
  for (const file of packs) {
    const rows = readRoles(file);
    assert.deepEqual(Object.keys(rows).sort(), keys, file);
    const disclosure = Object.keys(rows).find(key => key.includes('do not automatically publish a plugin'));
    assert.ok(disclosure && rows[disclosure].includes('20'), file + ' Creator disclosure');
    const instructions = new Set();
    for (const [key, text] of Object.entries(rows)) {
      assert.ok(text.trim() && text !== key, file + ' ' + key);
      assert.deepEqual(text.match(/\d+/g), key.match(/\d+/g), file + ' ' + key);
      if (key.endsWith('.')) {
        assert.ok(!instructions.has(text), file + ' repeats ' + text);
        instructions.add(text);
      }
    }
  }
});
