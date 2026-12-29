// Disposable local data only; no payment provider calls or real balances.
// The phone Tournaments header must pin and unpin when content above it changes size with no
// scroll at all, as when the Sunday Crown card appears after its fetch.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { startSandbox } from './contributor-sandbox.mjs';

const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true };
const SPACER = 240;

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
    body: JSON.stringify({ login: `sticky${Date.now()}`, nick: `Sticky ${Date.now() % 100000}`, password: 'disposable-sticky-test' }),
  });
  const { token } = await register.json();
  assert.ok(token, 'a disposable player was registered');
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim()), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewport(PHONE);
  await page.evaluateOnNewDocument((t) => { localStorage.setItem('ggpoker.token', t); sessionStorage.setItem('ggpoker.entered', '1'); localStorage.setItem('ggpoker.welcomeSeen', '1'); }, token);
  await page.goto(`${sandbox.url}/#/tournaments`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('div.me .me-sticky');

  // Fixture: room to scroll, a block above the header that can collapse, no scroll anchoring
  // (which would itself fire a scroll), and a count of scroll events.
  await page.evaluate((spacer) => {
    const root = document.querySelector('div.me');
    root.style.overflowAnchor = 'none';
    const header = root.querySelector('.me-sticky');
    const block = document.createElement('div');
    block.id = 'sticky-smoke-block';
    block.style.height = `${spacer}px`;
    header.previousElementSibling.before(block);
    const tail = document.createElement('div');
    tail.style.height = '2400px';
    root.append(tail);
    window.stickySmokeScrolls = 0;
    root.addEventListener('scroll', () => { window.stickySmokeScrolls += 1; });
  }, SPACER);
  const frames = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const state = () => page.evaluate(() => ({
    stuck: document.querySelector('div.me .me-sticky').classList.contains('is-stuck'),
    scrolls: window.stickySmokeScrolls,
  }));

  // Just above the pin point: not stuck.
  await page.evaluate(() => {
    const root = document.querySelector('div.me');
    const anchor = root.querySelector('.me-sticky').previousElementSibling;
    root.scrollTop += anchor.getBoundingClientRect().top - root.getBoundingClientRect().top - 60;
  });
  await frames();
  assert.equal((await state()).stuck, false, 'the header is not pinned before it reaches the top');

  // The block above collapses with no scroll: the header has now passed the top and must pin.
  await page.evaluate(() => { window.stickySmokeScrolls = 0; document.getElementById('sticky-smoke-block').style.height = '0px'; });
  await frames();
  let now = await state();
  assert.equal(now.scrolls, 0, 'the layout change fired no scroll event');
  assert.equal(now.stuck, true, 'the header pins when content above it shrinks');

  // The block grows back, still with no scroll: the header is below the top again and must unpin.
  await page.evaluate((spacer) => { window.stickySmokeScrolls = 0; document.getElementById('sticky-smoke-block').style.height = `${spacer}px`; }, SPACER);
  await frames();
  now = await state();
  assert.equal(now.scrolls, 0, 'the layout change fired no scroll event');
  assert.equal(now.stuck, false, 'the header unpins when content above it grows');

  // One scroll step straight past the anchor, from below the view to above it, never crosses
  // the view, so only the scroll path can pin the header.
  await page.evaluate(() => {
    const root = document.querySelector('div.me');
    document.getElementById('sticky-smoke-block').style.height = `${root.clientHeight * 2}px`;
    root.scrollTop = 0;
  });
  await frames();
  assert.equal((await state()).stuck, false, 'the header starts below the view');
  await page.evaluate(() => {
    const root = document.querySelector('div.me');
    const anchor = root.querySelector('.me-sticky').previousElementSibling;
    root.scrollTop += anchor.getBoundingClientRect().top - root.getBoundingClientRect().top + root.clientHeight;
  });
  await frames();
  assert.equal((await state()).stuck, true, 'a jump past the anchor pins the header');
  await page.evaluate(() => { document.querySelector('div.me').scrollTop = 0; });
  await frames();
  assert.equal((await state()).stuck, false, 'a jump back to the top unpins it');

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true }));
} finally {
  await cleanup();
}
