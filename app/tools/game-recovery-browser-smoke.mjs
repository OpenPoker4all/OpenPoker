// Run after pnpm build. All accounts, sockets and stakes live on a disposable loopback server.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer } from '../server/test-helpers.js';

const srv = await startServer();
const browser = await puppeteer.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'google-chrome', pipe: true });
try {
  for (const width of [390, 1440]) {
    const { data: account } = await srv.post('/api/auth/guest', { body: {} });
    const page = await (await browser.createBrowserContext()).newPage();
    await page.setViewport({ width, height: 844, isMobile: width < 600, hasTouch: width < 600 });
    await page.evaluateOnNewDocument(token => {
      localStorage.setItem('ggpoker.token', token);
      localStorage.setItem('ggpoker.welcomeSeen', '1');
      sessionStorage.setItem('ggpoker.entered', '1');
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          if (new URL(this.url).pathname === '/ws') window.game = this;
        }
      };
    }, account.token);
    const table = width === 390 ? 'nlh-bronze-01' : 'nlh-bronze-02';
    const initial = await srv.balance(account.token);
    const address = srv.base + '/#/table/' + table + '?buyin=2000';
    await page.goto(address);
    await page.waitForSelector('.table-leave-btn');
    await page.waitForFunction(() => document.body.innerText.includes('Stop watching'));
    assert.equal(await srv.balance(account.token), initial, 'a pasted link cannot buy in');
    await page.goto(srv.base + '/#/?play=1');
    await page.waitForFunction(() => !document.querySelector('.table-screen'));
    await page.goto(address);
    await page.waitForSelector('.act-call:enabled', { visible: true });
    // A champion can keep the seat through settlement. The award must refresh
    // the profile even before the player visits the home screen.
    const profile = page.waitForResponse(r => r.url() === srv.base + '/api/me' && r.ok(), { timeout: 5000 });
    await page.evaluate(id => {
      const event = { type: 'tourney_win', id, nick: 'Fixture', prize: 100, tableName: 'Practice' };
      window.game.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'event', event }) }));
    }, account.user.id);
    await profile;
    await page.reload();
    await page.waitForSelector('.act-call:enabled', { visible: true });
    await page.setOfflineMode(true);
    await page.evaluate(() => window.game.close());
    await page.waitForFunction(() => document.querySelector('.table-topbar')?.textContent.includes('Reconnecting'));
    assert.equal(await page.$('.act-btn:enabled'), null, 'betting unavailable offline');
    await page.waitForSelector('.seat-offline', { visible: true, timeout: 3000 });
    if (width === 390) await page.$eval('.table-menu-btn', button => button.click());
    const exit = await page.waitForFunction(() => [...document.querySelectorAll('button')].find(e => e.offsetWidth && e.innerText.trim() === 'Leave table'));
    await exit.evaluate(button => button.click());
    await page.waitForSelector('.modal-foot .btn-red:disabled');
    await page.setOfflineMode(false);
    await page.waitForSelector('.modal-foot .btn-red:enabled');
    assert.equal(await srv.balance(account.token), initial - 2000, 'only one buy-in');
    await page.$eval('.modal-foot .btn-red', button => button.click());
    await page.waitForFunction(() => !location.hash.includes('/table/'));
    assert.equal(await srv.balance(account.token), initial, 'cash-out confirmed before navigation');
    console.log(width, 'offline actions, warning, reconnect and exit passed');
    await page.close();
  }
} finally {
  await browser.close();
  await srv.stop();
}
