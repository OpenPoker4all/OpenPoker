// Run from app with Node. The test uses only a disposable sandbox account.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';

const executablePath = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync);
const sandbox = await startSandbox({ signal: stopOnSignals() });
let browser;
try {
  browser = await puppeteer.launch({ executablePath, headless: true });
  for (const [route, width] of [['/marketplace', 1440], ['/c/test-club', 390], ['/admin', 1440]]) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height: 850, isMobile: width < 500 });
    const signIn = async () => {
      const response = await fetch(sandbox.api + '/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ login: 'admin', password: sandbox.password }),
      });
      assert.equal(response.status, 200);
      return (await response.json()).token;
    };
    await page.evaluateOnNewDocument(token => {
      localStorage.setItem('ggpoker.token', token);
      sessionStorage.setItem('ggpoker.entered', '1');
      localStorage.setItem('ggpoker.welcomeSeen', '1');
    }, await signIn());
    const connected = page.waitForResponse(r => r.url().endsWith('/api/notifications/stream') && r.ok());
    await page.goto(sandbox.url + '/#' + route, { waitUntil: 'domcontentloaded' });
    await connected;
    await page.waitForSelector(".ls-content:not([inert])", { timeout: 30000 });
    assert.equal(new URL(page.url()).hash, '#' + route);
    await signIn();
    await page.waitForSelector('.session-replaced[open]', { visible: true, timeout: 8000 });
    assert.equal(await page.$$eval('.session-replaced', nodes => nodes.length), 1);
    assert.ok(await page.$eval('.session-replaced', el => el.scrollWidth <= el.clientWidth));
    await page.click('.session-replaced button');
    await page.waitForFunction(() => document.activeElement?.id === 'login-id' && !document.querySelector('.session-replaced'), { timeout: 10000 });
    console.log('PASS', route, width);
    await context.close();
  }
} finally {
  await browser?.close();
  await sandbox.close();
}
