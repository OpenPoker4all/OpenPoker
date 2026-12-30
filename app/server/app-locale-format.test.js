// Numbers and dates follow the language chosen in the app, not the phone's locale. On a
// Romanian-locale phone with English selected, production showed "40.700,63 Play",
// "1.000 tournament chips" and "dum., 6 dec., 13:16".
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appLocale, localeForLanguage, setAppLanguage, LANGUAGE_LOCALES, DEFAULT_LOCALE,
} from '../src/lib/appLocale.ts';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const HELPER = join('lib', 'appLocale.ts');

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

// A call with no locale, or with undefined / [] (both mean "the device locale").
const BARE_CALL = /(\.toLocale(?:String|DateString|TimeString)|\bIntl\.[A-Za-z]+Format)\(\s*(?:undefined|\[\s*\])?\s*[,)]/g;

test('no number or date formatting in app/src falls back to the device locale', () => {
  const offenders = sourceFiles(SRC).flatMap((file) => {
    const rel = relative(SRC, file);
    if (rel === HELPER) return [];
    return readFileSync(file, 'utf8').split('\n').flatMap((line, i) =>
      (line.match(BARE_CALL) || []).map((call) => `${rel}:${i + 1} ${call}`));
  });
  assert.deepEqual(offenders, [], `pass appLocale() as the locale:\n${offenders.join('\n')}`);
});

// On 2026-12-06 a Romanian player still saw "104,834 Online", a "1,990,334.10" jackpot and
// "10,000" stacks: 46 calls pinned 'en-US' instead of following the chosen language.
const PINNED_CALL = /(\.toLocale(?:String|DateString|TimeString)|\bIntl\.[A-Za-z]+Format)\(\s*'en-US'/g;

test('no number or date formatting in app/src is pinned to en-US', () => {
  const offenders = sourceFiles(SRC).flatMap((file) => {
    const rel = relative(SRC, file);
    if (rel === HELPER) return [];
    return readFileSync(file, 'utf8').split('\n').flatMap((line, i) =>
      (line.match(PINNED_CALL) || []).map((call) => `${rel}:${i + 1} ${call}`));
  });
  assert.deepEqual(offenders, [], `pass appLocale() as the locale:\n${offenders.join('\n')}`);
});

test('English maps to en-US and every app language has a locale', () => {
  const i18n = readFileSync(join(SRC, 'lib', 'i18n.tsx'), 'utf8');
  const codes = [...i18n.matchAll(/\{ code: '([^']+)', label:/g)].map((m) => m[1]);
  assert.ok(codes.length >= 30, 'reads the LANGS list from i18n.tsx');
  assert.equal(localeForLanguage('en'), 'en-US');
  for (const code of codes) {
    assert.ok(LANGUAGE_LOCALES[code], `${code} has a locale`);
    assert.doesNotThrow(() => new Intl.NumberFormat(localeForLanguage(code)), code);
  }
});

test('regional codes map to their BCP 47 locale, unknown codes to en-US', () => {
  assert.equal(localeForLanguage('ro'), 'ro-RO');
  assert.equal(localeForLanguage('pt-br'), 'pt-BR');
  assert.equal(localeForLanguage('zh-tw'), 'zh-TW');
  assert.equal(localeForLanguage('uk-ua'), 'uk-UA');
  assert.equal(localeForLanguage('PT-BR'), 'pt-BR');
  assert.equal(localeForLanguage('xx'), DEFAULT_LOCALE);
  assert.equal(localeForLanguage(''), DEFAULT_LOCALE);
  assert.equal(localeForLanguage(null), DEFAULT_LOCALE);
});

test('Arabic keeps Latin digits for chip counts', () => {
  assert.equal((1000).toLocaleString(localeForLanguage('ar')).replace(/\D/g, ''), '1000');
});

test('the active language drives appLocale(), whatever the device locale', () => {
  setAppLanguage('en');
  assert.equal(appLocale(), 'en-US');
  assert.equal((40700.63).toLocaleString(appLocale(), { minimumFractionDigits: 2 }), '40,700.63');
  assert.equal((1000).toLocaleString(appLocale()), '1,000');
  setAppLanguage('ro');
  assert.equal((1000).toLocaleString(appLocale()), '1.000');
  setAppLanguage('de');
  assert.equal(appLocale(), 'de-DE');
  setAppLanguage(undefined);
  assert.equal(appLocale(), 'en-US');
});

test('the language picker updates the formatting locale', () => {
  const i18n = readFileSync(join(SRC, 'lib', 'i18n.tsx'), 'utf8');
  assert.match(i18n, /import \{ setAppLanguage \} from '\.\/appLocale';/);
  assert.match(i18n, /localStorage\.setItem\('ggpoker\.language', code\);\n\s*setAppLanguage\(code\);/);
});

test('Play Money balances keep no dollar sign', () => {
  const topBar = readFileSync(join(SRC, 'components', 'mobile', 'MobileTopBar.tsx'), 'utf8');
  assert.match(topBar, /\(user\.balance \/ 100\)\.toLocaleString\(appLocale\(\), \{[^}]*\}\)\} Play</);
  const playLines = topBar.split('\n').filter((line) => line.includes('} Play<'));
  assert.ok(playLines.length > 0);
  for (const line of playLines) assert.doesNotMatch(line, /\$\{?\(user\.balance/);
});

test('changing the language re-renders the open page so numbers reformat at once', () => {
  const app = readFileSync(join(SRC, 'App.tsx'), 'utf8');
  assert.match(app, /import \{ useI18n \} from '\.\/lib\/i18n';/);
  // AppContent reads the language, and the memoized page depends on it, so a switch
  // re-renders every screen in place (no remount, an open table keeps its state).
  assert.match(app, /function AppContent\(\) \{\n[^\n]*\n  const \{ lang \} = useI18n\(\);/);
  assert.match(app, /\}, \[route, loading, lang\]\);/);
});

test('the short Play balance unit cannot be translated as a game command', () => {
  const mobile = readFileSync(join(SRC, 'components/mobile/MobileTopBar.tsx'), 'utf8');
  const desktop = readFileSync(join(SRC, 'components/AccountRail.tsx'), 'utf8');
  assert.match(mobile, /<b translate="no"[^>]*>[^<]*\} Play<\/b>/);
  assert.match(desktop, /<span translate="no"[^>]*>Play<\/span>/);
  for (const component of [mobile, desktop]) assert.ok(component.includes("title={t('Free Play Money · no cash value')}"));
});
