import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
const admin = read('pages/Admin.tsx');
const dictionary = JSON.parse(read('lib/i18n-admin.json'));

test('Admin starts in English and retains Romanian dashboard translations', () => {
  const descriptions = [...admin.split('const AREA_DESCRIPTIONS')[1].split('};')[0].matchAll(/\w+: '([^']+)'/g)].map(match => match[1]);
  assert.equal(descriptions.length, 17);
  for (const text of ['Your platform at a glance', 'Search admin areas', 'Open →', ...descriptions]) {
    assert.ok(admin.includes(text), text);
    assert.equal(dictionary[text]?.en, text);
    assert.ok(dictionary[text]?.ro, text);
  }
  assert.equal(admin.match(/[ăâîșț]/iu), null);
});

test('Admin searches translated labels and descriptions using the active locale', () => {
  assert.ok(admin.includes('t(item.label)'));
  assert.ok(admin.includes('t(AREA_DESCRIPTIONS[item.key]'));
  assert.ok(!admin.includes("'ro-RO'"));
});

test('Marketplace and finance controls use English source text and locale-aware formatting', () => {
  for (const component of ['AdminMarketplace', 'AdminMarketplaceFinance', 'ManagementPlugins']) {
    const source = read('components/' + component + '.tsx');
    assert.deepEqual(source.match(/[ăâîșț]|ro-RO/giu) || [], [], component);
  }
});

test('native Admin dialogs and product notices use complete translations', () => {
  for (const component of ['AdminMarketplace', 'AdminMarketplaceFinance']) {
    const source = read('components/' + component + '.tsx');
    assert.equal(/window\.confirm\((?!t\()/.test(source), false);
    for (const [, key] of source.matchAll(/(?:window\.confirm|setNotice)\(t\('([^']+)'\)/g)) {
      assert.ok(dictionary[key]?.ro, key);
      const placeholders = text => (text.match(/\{\w+\}/g) || []).sort();
      assert.deepEqual(placeholders(dictionary[key].ro), placeholders(key));
    }
  }
});
