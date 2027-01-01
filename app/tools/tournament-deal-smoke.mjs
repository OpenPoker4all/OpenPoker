// Run after npm run build with CHROME_PATH set. Each scenario has a disposable play-money server.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { openFixtureDb, startServer } from '../server/test-helpers.js';

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, pipe: true });
try {
  await Promise.all(['table', 'split', 'deadline'].map(check));
} finally {
  await browser.close();
}

async function check(mode) {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '150' } });
  const contexts = [];
  try {
    const id = 'deal-' + mode;
    const route = '/api/tournaments/' + id;
    const admin = await srv.login('admin', 'admin123');
    const deadline = mode === 'deadline';
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id, name: 'Deal Cup', buyin: 100, fee: 10, starting_stack: 1000, gtd: 1000,
      max_players: 6, late_reg: deadline ? 1 : 0, start_at: new Date(Date.now() + 3600000).toISOString(),
    } });
    assert.equal(made.status, 200);
    const tokens = [];
    for (const login of ['dealAlice', 'dealBob', 'dealGuest']) {
      const account = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'fixture-only-123' } });
      const { token } = account.data;
      if (tokens.length < 2) assert.equal((await srv.post(route + '/register', { token })).status, 200);
      tokens.push(token);
    }
    const db = openFixtureDb(srv.dataDir);
    const start = Date.now() - (deadline ? 46000 : 1000);
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(start).toISOString(), id);
    db.close();
    const play = await srv.post(route + '/play', { token: tokens[0] });
    assert.equal(play.status, 200);
    const pages = await Promise.all([390, 1440].map(async (width, index) => {
      const context = await browser.createBrowserContext();
      contexts.push(context);
      const page = await context.newPage();
      await page.setViewport({ width, height: index ? 960 : 844, isMobile: !index, hasTouch: !index });
      await page.evaluateOnNewDocument(token => {
        localStorage.setItem('ggpoker.token', token);
        localStorage.setItem('ggpoker.welcomeSeen', '1');
        sessionStorage.setItem('ggpoker.entered', '1');
      }, tokens[deadline ? 2 : index]);
      const path = deadline ? 'tournaments?id=' + id : 'table/' + play.data.tableId + '?resume=1';
      await page.goto(srv.base + '/#/' + path);
      return page;
    }));
    const both = fn => Promise.all(pages.map(fn));
    if (deadline) {
      await both(page => page.waitForFunction(() => document.body.innerText.includes('Register · 1.10')));
      await both(page => page.waitForFunction(() => !document.body.innerText.includes('Register · 1.10')));
      assert.ok(Math.abs(Date.now() - (start + 60000)) < 1500, 'close at the deadline, before another lobby poll');
    } else {
      await both(page => page.waitForSelector('.mtt-ctrl-btn.tone-gold'));
      if (mode === 'split') {
        const [mobile, desktop] = pages;
        await mobile.waitForSelector('.cardSqueeze canvas');
        const request = '.mtt-ctrl-btn.tone-gold';
        await mobile.tap(request);
        await mobile.waitForFunction(() => document.body.innerText.includes('Cancel Deal Request'));
        await desktop.click(request);
        await both(page => page.waitForSelector('.mtt-ctrl-btn.tone-emerald', { timeout: 45000 }));
        await mobile.tap('.mtt-ctrl-btn.tone-emerald');
        await mobile.waitForFunction(() => document.body.innerText.includes('Accepted (1/2)'));
        await desktop.click('.mtt-ctrl-btn.tone-crimson');
        await both(async page => {
          await page.waitForFunction(() => document.body.innerText.includes('Deal declined or expired'));
          assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /Deal accepted|ICM Deal Agreed/);
        });
      } else {
        // The table ballot can only start between hands.
        await pages[1].waitForFunction(() => {
          const propose = [...document.querySelectorAll('button')].find(b => b.innerText === 'Propose ICM deal');
          if (!propose) return false;
          propose.click();
          return true;
        }, { timeout: 45000 });
        await both(async page => {
          await page.waitForFunction(() => document.body.innerText.includes('for the title'));
          const text = await page.evaluate(() => document.body.innerText);
          assert.match(text, /ICM deal: 4\.\d\d for you · 0\.50 for the title/);
          assert.doesNotMatch(text, /Make a Deal/);
        });
      }
    }
    console.log(mode, 'passed at 390 and 1440');
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    await srv.stop();
  }
}
