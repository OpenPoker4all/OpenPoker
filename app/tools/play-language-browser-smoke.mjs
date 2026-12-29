// Disposable local data only; no payment provider calls or real balances.
// Play-page text is kept one file per language. A player who chose Romanian must see the lobby in
// Romanian after fetching the Romanian file alone, and changing language in the same session must
// fetch only the new language and leave no text behind in the old one.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox } from './contributor-sandbox.mjs';

const DESKTOP = { width: 1280, height: 900 };
const MINIMUM_TRANSLATED_TEXTS = 5;
// On a timer, not on animation frames: a page behind another tab draws no frames.
const POLL_MS = 100;
const PLAY = path.join(import.meta.dirname, '../src/lib/i18n-play');
const dictionary = (lang) => JSON.parse(readFileSync(path.join(PLAY, `${lang}.json`), 'utf8'));
const romanian = dictionary('ro');
const german = dictionary('de');

let browser;
let closing;
const stopping = new AbortController();
// Kept before it is awaited, so cleanup can still close a sandbox that was starting.
const starting = startSandbox({ signal: stopping.signal });
const cleanup = () => (closing ||= (async () => {
  await browser?.close().catch(() => {});
  // A failed start has already removed what it made.
  const started = await starting.catch(() => null);
  await started?.close();
})());
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, () => {
    stopping.abort();
    void cleanup().finally(() => process.exit(code));
  });
}

/** How the play text on screen reads: counts per language, and what is still in English. */
const reading = (page, languages, baseline) => page.evaluate((files, englishPage) => {
  const shown = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('script,style')) continue;
    const text = node.nodeValue.trim();
    if (text) shown.add(text);
  }
  const result = { english: [] };
  const [first] = Object.values(files);
  for (const text of shown) if (first[text] && first[text] !== text) result.english.push(text);
  // A word can be spelled the same in two languages, or be text the English page shows too: only
  // text that belongs to one language alone says which language the page is in.
  const english = new Set([...Object.keys(first), ...englishPage]);
  for (const [lang, file] of Object.entries(files)) {
    const elsewhere = new Set(Object.entries(files).filter(([code]) => code !== lang).flatMap(([, other]) => Object.values(other)));
    result[lang] = [...new Set(Object.values(file))].filter((translated) => shown.has(translated) && !english.has(translated) && !elsewhere.has(translated));
  }
  return result;
}, languages, baseline);
const settled = (page, languages, lang) => page.waitForFunction((files, wanted, minimum) => {
  const shown = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) { const text = node.nodeValue.trim(); if (text) shown.add(text); }
  const count = (file) => Object.entries(file).filter(([english, translated]) => translated !== english && shown.has(translated)).length;
  const untranslated = Object.entries(files[wanted] ?? Object.values(files)[0]).filter(([english, translated]) => translated !== english && shown.has(english)).length;
  return wanted === 'en' ? untranslated >= minimum : count(files[wanted]) >= minimum && untranslated === 0;
}, { timeout: 15000, polling: POLL_MS }, languages, lang, MINIMUM_TRANSLATED_TEXTS);

const sandbox = await starting;
try {
  const register = await fetch(sandbox.api + '/api/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: `lang${Date.now()}`, nick: `Lang ${Date.now() % 100000}`, password: 'disposable-language-test' }),
  });
  const { token } = await register.json();
  assert.ok(token, 'a disposable player was registered');
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim()), headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  const fetched = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { const match = request.url().match(/i18n-play\/([a-z-]+)(?:-[\w-]+)?\.js(?:on)?/); if (match) fetched.push(match[1]); });
  await page.setViewport(DESKTOP);
  await page.evaluateOnNewDocument((t) => { localStorage.setItem('ggpoker.token', t); sessionStorage.setItem('ggpoker.entered', '1'); localStorage.setItem('ggpoker.welcomeSeen', '1'); }, token);
  await page.goto(`${sandbox.url}/#/?play=1&game=holdem`, { waitUntil: 'networkidle2' });
  const languages = { ro: romanian, de: german };
  const checks = [];

  await settled(page, languages, 'en');
  const baseline = await page.evaluate(() => {
    const shown = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) { const text = node.nodeValue.trim(); if (text) shown.add(text); }
    return [...shown];
  });
  assert.deepEqual(fetched, [], 'English fetches no play dictionary');
  checks.push('English fetches no play dictionary');

  await page.evaluate(() => localStorage.setItem('ggpoker.language', 'ro'));
  await page.reload({ waitUntil: 'networkidle2' });
  await settled(page, languages, 'ro');
  const first = await reading(page, languages, baseline);
  assert.deepEqual(first.english, [], 'no play text is left in English once Romanian has loaded');
  assert.deepEqual(first.de, [], 'nothing reads in German');
  assert.deepEqual(fetched, ['ro'], 'only the Romanian play dictionary was fetched');
  checks.push(`Romanian lobby shows ${first.ro.length} play texts in Romanian after fetching the Romanian file alone`);

  // Text a person typed carries translate="no" and stays as typed, and marked text that ends its
  // parent does not stop the translator before the text that follows it.
  const typed = Object.keys(romanian).find((english) => /^[A-Z][a-z]+$/.test(english) && romanian[english] !== english);
  assert.ok(typed, 'the Romanian file translates at least one single word');
  await page.evaluate((word) => {
    const probe = document.createElement('div');
    probe.id = 'language-probe';
    probe.innerHTML = '<p><span translate="no"></span></p><p></p>';
    probe.querySelector('span').textContent = word;
    probe.lastElementChild.textContent = word;
    document.body.append(probe);
  }, typed);
  await page.waitForFunction((word) => document.querySelector('#language-probe > p:last-child')?.textContent !== word, { timeout: 15000, polling: POLL_MS }, typed);
  const probe = await page.evaluate(() => ({ kept: document.querySelector('#language-probe span').textContent, translated: document.querySelector('#language-probe > p:last-child').textContent }));
  assert.equal(probe.kept, typed, 'marked text stays as typed');
  assert.notEqual(probe.translated, typed, 'the text after marked text is translated');
  await page.evaluate(() => document.querySelector('#language-probe').remove());
  checks.push(`A name spelled like the word "${typed}" stays as typed, and the text after it is still translated`);

  // Another window of the same player changes the language, as the language menu does.
  const other = await browser.newPage();
  await other.goto(`${sandbox.url}/version.json`, { waitUntil: 'domcontentloaded' });
  const choose = async (lang) => { await other.evaluate((code) => localStorage.setItem('ggpoker.language', code), lang); await page.bringToFront(); };
  await choose('de');
  await settled(page, languages, 'de');
  const second = await reading(page, languages, baseline);
  assert.deepEqual(second.ro, [], 'no Romanian text is left after changing to German');
  assert.deepEqual(second.english, []);
  assert.deepEqual(fetched, ['ro', 'de'], 'changing language fetched the German file only');
  checks.push(`German replaces it in the same session (${second.de.length} play texts), fetching the German file only`);

  await choose('ro');
  await settled(page, languages, 'ro');
  assert.deepEqual((await reading(page, languages, baseline)).de, [], 'no German text is left after changing back');
  assert.deepEqual(fetched, ['ro', 'de'], 'a language already used is not fetched again');
  checks.push('Changing back to Romanian fetches nothing new');

  await choose('en');
  await settled(page, languages, 'en');
  const last = await reading(page, languages, baseline);
  assert.deepEqual([...last.ro, ...last.de], [], 'English leaves no translated text behind');
  checks.push('English restores every play text');

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ checks }));
} finally {
  await cleanup();
}
