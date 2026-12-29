// Disposable local data only; no payment provider calls or real balances.
// Samsung Internet's night filter darkens CSS fills, so brand buttons get a painted canvas there.
// This checks the painter in Chrome with a Samsung user agent, and that other browsers get none.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { startSandbox } from './contributor-sandbox.mjs';

const SAMSUNG_UA = 'Mozilla/5.0 (Linux; Android 15; SM-S926B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36';
const CHROME_UA = 'Mozilla/5.0 (Linux; Android 15; SM-S926B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true };
const SETTLE_MS = 400;
// The canvas samples a gradient, so allow a few levels either side of the stop colour.
const near = (actual, expected, message) => assert.ok(actual.every((value, i) => Math.abs(value - expected[i]) <= 6), `${message}: got ${actual}`);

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
// A CI timeout or Ctrl-C skips finally. The backend runs in its own process group, so it is
// stopped at once: CI force-kills this group 5 s later, and Puppeteer exits on Ctrl-C.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.once(signal, () => {
    stopping.abort();
    void cleanup().finally(() => process.exit(code));
  });
}
const sandbox = await starting;
try {
  const register = await fetch(sandbox.api + '/api/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: `brand${Date.now()}`, nick: 'Brand check', password: 'disposable-brand-test' }),
  });
  const { token } = await register.json();
  assert.ok(token, 'a disposable player was registered');
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim()), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  const open = async (userAgent, route) => {
    const page = await browser.newPage();
    page.on('pageerror', (error) => errors.push(`${route}: ${error.message}`));
    await page.setUserAgent(userAgent);
    await page.setViewport(PHONE);
    await page.evaluateOnNewDocument((t) => { localStorage.setItem('ggpoker.token', t); sessionStorage.setItem('ggpoker.entered', '1'); localStorage.setItem('ggpoker.welcomeSeen', '1'); }, token);
    await page.goto(`${sandbox.url}/#/${route}`, { waitUntil: 'networkidle2' });
    return page;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  // Middle pixel of the control's own painted canvas, or null.
  const surface = (page, selector) => page.$eval(selector, (control) => {
    const canvas = control.querySelector(':scope > canvas.op-auto-surface');
    if (!canvas) return null;
    return { mid: Array.from(canvas.getContext('2d').getImageData(0, 31, 1, 1).data.slice(0, 3)), hidden: canvas.getAttribute('aria-hidden'), label: getComputedStyle(control).color };
  });

  const cashier = await open(SAMSUNG_UA, 'cashier');
  await cashier.waitForSelector('.cashier-next');
  await settle();
  const red = await surface(cashier, '.cashier-next');
  assert.ok(red, 'the red cashier action is painted on Samsung');
  near(red.mid, [216, 43, 51], 'the painted fill is brand red');
  assert.equal(red.hidden, 'true', 'screen readers skip the canvas');
  assert.equal(red.label, 'rgb(255, 255, 255)', 'the label stays white');

  // React rewrites a lone text label with textContent, which drops the canvas; it must come back.
  await cashier.$eval('.cashier-next', (control) => { control.textContent = control.textContent; });
  await settle();
  assert.ok(await surface(cashier, '.cashier-next'), 'the canvas returns after a text reset');

  // A control that stops being a brand fill loses its canvas.
  await cashier.$eval('.cashier-next', (control) => control.classList.replace('cashier-next', 'cashier-next-off'));
  await settle();
  assert.equal(await cashier.$eval('.cashier-next-off', (control) => control.querySelector(':scope > canvas.op-auto-surface')), null, 'an unmarked control keeps no canvas');

  const propbets = await open(SAMSUNG_UA, 'propbet');
  await propbets.waitForSelector('.pb-create');
  await settle();
  const green = await surface(propbets, '.pb-create');
  assert.ok(green, 'the green create action is painted on Samsung');
  near(green.mid, [20, 127, 66], 'the painted fill is brand green');

  // Payment buttons are orange even though they are also main actions.
  await propbets.evaluate(() => {
    const host = document.createElement('div');
    host.className = 'org-page';
    host.innerHTML = '<button type="button" class="org-primary org-pay">Pay entry</button>';
    document.querySelector('#root').append(host);
  });
  await settle();
  const orange = await surface(propbets, '.org-page .org-pay');
  assert.ok(orange, 'the orange payment action is painted on Samsung');
  near(orange.mid, [196, 82, 10], 'the painted fill is brand orange');

  const chrome = await open(CHROME_UA, 'cashier');
  await chrome.waitForSelector('.cashier-next');
  await settle();
  assert.equal(await surface(chrome, '.cashier-next'), null, 'other browsers keep the plain CSS fill');

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, red: red.mid, green: green.mid, orange: orange.mid }));
} finally {
  await cleanup();
}
