// Run after npm run build with CHROME_PATH set. Uses disposable play-money accounts only.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer } from '../server/test-helpers.js';

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, pipe: true });
try {
  await Promise.all(['cancel', 'underfilled', 'live', 'back'].map(check));
} finally {
  await browser.close();
}

async function check(mode) {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '150' } });
  try {
    const admin = await srv.login('admin', 'admin123');
    const id = 'return-' + mode;
    const url = '/api/admin/tournaments';
    const made = await srv.post(url, { token: admin, body: {
      ...(mode === 'back' ? { late_reg: 0, break_every_min: 60, break_len_min: 5 } : {}),
      id, name: 'Return Cup', buyin: 1000, fee: 100, starting_stack: 1000,
      start_at: new Date(Date.now() + 3600000).toISOString(),
    } });
    assert.equal(made.status, 200);
    const route = '/api/tournaments/' + id;
    const tokens = [];
    const names = ['returnAlice', 'returnBob'];
    if (mode === 'back') names.push('returnCarol', 'returnDan', 'returnEd');
    for (const login of names) {
      const account = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'fixture-only-123' } });
      const { token } = account.data;
      assert.equal((await srv.post(route + '/register', { token })).status, 200);
      tokens.push(token);
      if (mode === 'underfilled') break;
    }
    let link = srv.base + '/#/tournaments?id=' + id;
    if (mode === 'live' || mode === 'back') {
      srv.makeDue(id);
      const play = await srv.post(route + '/play', { token: tokens[0] });
      assert.equal(play.status, 200);
      if (mode === 'live') link = srv.base + '/#/table/' + play.data.tableId + '?resume=1';
    }
    const pages = await Promise.all([390, 1440].map(async (width, index) => {
      const page = await (await browser.createBrowserContext()).newPage();
      await page.setViewport({ width, height: width === 390 ? 844 : 960, isMobile: width === 390, hasTouch: width === 390 });
      await page.evaluateOnNewDocument(token => {
        localStorage.setItem('ggpoker.token', token);
        localStorage.setItem('ggpoker.welcomeSeen', '1');
        sessionStorage.setItem('ggpoker.entered', '1');
      }, tokens[index] ?? tokens[0]);
      await page.goto(link);
      if (mode !== 'back') await page.waitForFunction(live => live ? document.body.innerText.includes('returnAlice') :
        document.body.innerText.includes('Unregister') && document.body.innerText.includes('5,989.00'), {}, mode === 'live');
      return page;
    }));
    if (mode === 'back') {
      await Promise.all(pages.map(async (page, index) => {
        await page.waitForSelector('.tl-actions .tl-btn.go');
        await page.waitForFunction(() => {
          const ring = document.querySelector('.tl-ring');
          return ring?.innerText.includes('Break in') && ring.innerText.includes('Next');
        });
        assert.ok(await page.$$eval('.tl-ring em', timers => timers.length === 2 && timers.every(timer => {
          const r = timer.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth;
        })), 'both clocks are visible in the lobby');
        const network = await page.createCDPSession();
        const frames = [];
        network.on('Network.webSocketFrameSent', ({ response }) => {
          if (response.opcode === 1) frames.push(response.payloadData);
        });
        await network.send('Network.enable');
        await page.$eval('.tl-actions .tl-btn.go', button => button.click());
        await page.waitForSelector('.seat-lobby');
        if (index === 1) {
          await page.$eval('.table-leave-btn', button => button.click());
          await page.waitForSelector('.modal-foot .btn-red');
          const warning = await page.$eval('.modal-body', el => el.innerText);
          assert.match(warning, /forfeit/i);
          assert.doesNotMatch(warning, /returned to your balance/);
          await page.$eval('.modal-foot .btn-dark', button => button.click());
        }
        // The lobby list can load later. Check what the table actually sent on
        // unmount and confirm the server still offers the same seat.
        const table = await page.evaluate(() => location.hash.split('?')[0]);
        await page.goBack();
        await page.waitForFunction(() => location.hash.startsWith('#/tournaments') && !document.querySelector('.seat-lobby'));
        const resumed = await srv.post(route + '/play', { token: tokens[index] });
        assert.equal(resumed.status, 200, 'Back must not surrender the seat');
        assert.equal('#/table/' + resumed.data.tableId, table);
        assert.ok(frames.some(data => data.includes('join_table')));
        assert.ok(!frames.some(data => data.includes('leave_table')));
        await network.detach();
      }));
      console.log(mode, 'passed at 390 and 1440');
      return;
    }
    if (mode === 'underfilled') srv.makeDue(id);
    else assert.equal((await srv.post(url + '/' + id + '/cancel', { token: admin, body: {} })).status, 200);
    await Promise.all(pages.map(async page => {
      const lobby = () => page.waitForFunction(rescheduled => {
        const text = document.body.innerText;
        return location.hash.startsWith('#/tournaments') && text.includes('6,000.00') &&
          !text.includes('Unregister') && !text.split('\n').includes('Fold') &&
          (rescheduled ? text.includes('Register · 11.00') : !text.includes('Return Cup'));
      }, {}, mode === 'underfilled');
      await lobby();
      if (mode === 'live') {
        await page.goto(link);
        await lobby();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }));
    console.log(mode, 'passed at 390 and 1440');
  } finally { await srv.stop(); }
}
