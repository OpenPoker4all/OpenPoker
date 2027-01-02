// SPDX-License-Identifier: AGPL-3.0-only
// Run after pnpm build. Only uses a disposable, loopback-only Play Money server.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { startServer } from '../server/test-helpers.js';

const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath = process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim());
const server = await startServer({ env: { GGPOKER_BIND: '127.0.0.1' } });
let browser;
try {
  const { data: { token } } = await server.post('/api/auth/guest');
  assert.equal((await server.post('/api/tournaments/t11/register', { token, body: {} })).status, 200);
  browser = await puppeteer.launch({ executablePath, headless: true });
  const errors = [];
  for (const width of [320, 384, 430, 1280]) {
    const page = await browser.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(10000);
    await page.setViewport({ width, height: width === 320 ? 600 : 844, isMobile: width < 760, hasTouch: width < 760 });
    await page.evaluateOnNewDocument(value => {
      sessionStorage.setItem('ggpoker.entered', '1');
      localStorage.setItem('ggpoker.token', value);
      localStorage.setItem('ggpoker.welcomeSeen', '1');
      localStorage.setItem('ggpoker.sound', '0');
    }, token);
    const open = async route => page.goto('http://127.0.0.1:' + server.port + '/#/' + route);
    const tab = async i => page.click('.pmx-tabs button:nth-child(' + i + ')');
    const fits = async selector => {
      const overflow = await page.$$eval(selector, nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1
        || el.getBoundingClientRect().right > innerWidth + 1).map(el => [el.className, el.scrollWidth, el.clientWidth]));
      assert.deepEqual(overflow, [], width + 'px overflow ' + JSON.stringify(overflow));
    };
    // Hold yesterday's response while the UTC timer reloads today's unclaimed gift.
    let delayedGift;
    if (width === 320) {
      await page.evaluateOnNewDocument(() => {
        const schedule = window.setTimeout.bind(window);
        window.setTimeout = (fn, ms, ...args) => {
          const untilReset = 86400000 - Date.now() % 86400000;
          if (Math.abs(ms - untilReset) < 20) window.runRewardReset = fn;
          return schedule(fn, ms, ...args);
        };
      });
      await page.setRequestInterception(true);
      page.on('request', request => {
        if (!delayedGift && request.url().endsWith('/api/rewards/daily') && request.method() === 'POST') {
          delayedGift = request;
        } else void request.continue();
      });
    }
    await open('missions');
    await page.waitForSelector('.pmx-grid-2 .pmx-card');
    const skip = await page.$('.ls-skip');
    if (skip) await skip.click();
    await page.waitForSelector('.ls', { hidden: true });
    if (width === 320) {
      await page.waitForSelector('.pmx-gift:enabled');
      await page.click('.pmx-gift');
      await page.waitForFunction(() => document.querySelector('.pmx-gift').innerText.includes('Opening'));
      const reset = page.waitForResponse(r => r.url().endsWith('/api/rewards/daily') && r.request().method() === 'GET');
      await page.evaluate(() => window.runRewardReset());
      await reset;
      await page.waitForSelector('.pmx-grid-2 .pmx-card');
      await delayedGift.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ amount: 500 }) });
      await page.waitForFunction(() => !document.querySelector('.pmx-gift').innerText.includes('Opening'));
      await page.waitForSelector('.pmx-gift:enabled', { timeout: 3000 });
      await page.click('.pmx-gift');
      await page.waitForFunction(() => document.querySelector('.pmx-gift').innerText.includes('Claimed'));
      await page.waitForSelector('.pmx-grid-2 .pmx-card:first-child .pmx-btn:not(.pmx-ghost)');
      await page.click('.pmx-grid-2 .pmx-card:first-child .pmx-btn');
      await page.waitForFunction(() => document.querySelector('.pmx-claimed')?.innerText.includes('+10 tickets'));
    }
    await tab(4);
    await page.waitForFunction(() => document.querySelector('.pmx-table')?.innerText.includes('+10 Tickets'));
    await fits('.pmx, .pmx-table, .pmx-tabs, .pmx-gift');
    await tab(3);
    await page.waitForSelector('.wheel-seg');
    if (width === 320) {
      await page.locator('.pmx-wheel-side button').click();
    }
    await page.waitForSelector('.pmx-wheel-side [role=status]');
    assert.ok(await page.$eval('.pmx-wheel-side button', b => b.disabled));
    const { data: { wheel } } = await server.get('/api/rewards/daily', { token });
    const label = await page.$$eval('.wheel-seg', nodes => nodes.sort((a,b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0].textContent);
    assert.equal(Number(label.replace(',', '')), wheel.amount / 100);
    // The transparent corners of a rotated square extend beyond the circular wheel.
    // Check the visible labels against its stationary frame, plus the page itself.
    await fits('.pmx, .pmx-wheel-side');
    assert.ok(await page.$eval('.pmx-rotor', frame => {
      const box = frame.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && [...frame.querySelectorAll('.wheel-seg')].every(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const text = range.getBoundingClientRect();
        return text.left >= box.left && text.right <= box.right && text.top >= box.top && text.bottom <= box.bottom;
      });
    }));
    if (width < 760) {
      await open('tournaments');
      await page.waitForFunction(() => document.querySelector('.me-hero-copy small')?.textContent === 'Registered');
      await fits('.me-hero-copy, .me-hero-copy > *');
      assert.ok(await page.$eval('.me-hero', el => el.getBoundingClientRect().right <= innerWidth));
    }
    await page.close();
    console.log('PASS', width, 'px');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.stop();
}
