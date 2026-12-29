// Disposable local browser regression. Never submit a hosting, cleanup or purchase request.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';

const sandbox = await startSandbox({ signal: stopOnSignals() });
let browser;
try {
  const signup = await fetch(sandbox.api + '/api/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: 'onboardingfixture', nick: 'Fixture', password: 'local-sandbox-only' }),
  });
  assert.ok(signup.ok);
  const { token } = await signup.json();
  const read = async path => (await fetch(sandbox.api + path, { headers: { authorization: 'Bearer ' + token } })).json();
  const billing = await read('/api/marketplace/billing');
  const account = await read('/api/marketplace/billing/me');
  const access = await read('/api/marketplace/management/me');
  const submission = { publisher_id: 'p1', proof: { author: 'tester', merged: true, ci_url: '#' }, head_sha: 'a'.repeat(40), notes: '', reason: '' };
  const table = { game: 'holdem', seats: 4, sb: 50, bb: 100, fundedSeats: [{nick:'Sam',stack:500}] };
  const fixtures = {
    '/api/marketplace/billing': { ...billing, mode: 'enforce', tariffs: { ...billing.tariffs, tournament_setup: 1000, spin_setup: 200 } },
    '/api/marketplace/billing/me': { ...account, fee_credit_cents: 300, balance_cents: 5000 },
    '/api/marketplace/management/me': { ...access, access: access.access.map(a => ({ ...a, can_manage: true })) },
    '/api/tables/host': { tables: [
      { ...table, id: 'paid', name: 'Paid table', play_money: 0, chip_economy: 1 },
      { ...table, id: 'free', name: 'Free table', play_money: 1, chip_economy: 0 },
    ] },
    '/api/marketplace/contributor': { submissions: [
      { ...submission, id: 'a', plugin_id: 'alpha', pr_number: 1, status: 'approved', installed: false },
      { ...submission, id: 'b', plugin_id: 'beta', pr_number: 2, status: 'published', installed: true },
      { ...submission, id: 'c', plugin_id: 'beta', pr_number: 3, status: 'submitted', installed: false, proof: { ...submission.proof, merged: false } },
    ] },
    '/api/marketplace/publisher': { publisher: null, balance: null, offers: [{ product_id: 'contrib-beta', publisher_id: 'p1' }] },
  };
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message.slice(0,200)); });
  await page.setRequestInterception(true);
  page.on('request', req => {
    const {origin, pathname} = new URL(req.url());
    if (origin !== sandbox.url && !/^(data:|blob:)/.test(req.url())) return req.abort();
    if (req.method() !== 'GET' && /^\/api\/(tables|marketplace|tournaments)/.test(pathname)) {
      errors.push('Unexpected write ' + pathname);
      return req.abort();
    }
    if (Object.hasOwn(fixtures, pathname)) return req.respond({contentType:'application/json',body:JSON.stringify(fixtures[pathname])});
    return req.continue();
  });
  await page.evaluateOnNewDocument(value => {
    localStorage.setItem('ggpoker.token', value);
    sessionStorage.setItem('ggpoker.entered','1');
    localStorage.setItem('ggpoker.welcomeSeen','1');
  }, token);
  const open = async route => {
    await page.goto(sandbox.url + '/#' + route);
    await page.waitForSelector('.ls-content:not([inert])');
    await page.waitForSelector('.ls', {hidden:true});
  };
  await page.setViewport({width:1280,height:950});
  await open('/organiser');
  await page.waitForSelector('.ow-start');
  await page.locator('.ow-start-note button').click();
  await page.waitForSelector('.host-row');
  const rows = await page.$$eval('.host-row', els => els.map(el => el.innerText));
  assert.match(rows[0], /settlement/i);
  assert.doesNotMatch(rows[0], /Play Money|Resolve funded seats/);
  assert.match(rows[1], /Resolve funded seats/);
  const deleteButtons = await page.$$('.host-list .host-row button:last-child');
  // The route change temporarily disables pointer events during the opening animation.
  const clickReady = async button => {
    await button.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.waitForFunction(el => {
      const r = el.getBoundingClientRect();
      return !el.disabled && el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2));
    }, {timeout: 8000}, button);
    await button.click();
  };
  const dismissConfirmation = async (button, label) => {
    const dialog = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Missing confirmation for ' + label)), 8000);
      page.once('dialog', async d => {
        clearTimeout(timeout);
        await d.dismiss();
        resolve(d.message());
      });
    });
    const [message] = await Promise.all([dialog, clickReady(button)]);
    return message;
  };
  await clickReady(deleteButtons[0]);
  await page.waitForFunction(() => document.querySelector('.toasts')?.textContent.includes('settlement controls'),{timeout:3000});
  assert.doesNotMatch(await page.$eval('.toasts', el => el.innerText), /Play Money/);
  await clickReady(deleteButtons[1]);
  await page.waitForFunction(() => document.querySelector('.toasts')?.innerText.includes('return your Play Money'));
  // Another player settles while this dialog remains open. Stop at confirmation.
  fixtures['/api/tables/host'].tables[0].fundedSeats = [];
  assert.match(await dismissConfirmation(deleteButtons[0], 'settled table'), /Delete this private table/);
  await page.waitForFunction(() => document.querySelector('.host-row')?.innerText.includes('empty'));
  console.log('Paid and free deletion guidance and live seat refresh passed');
  await clickReady(await page.$('input[name="host-economy"][value="organizer"]'));
  for (const [tab, gross, covered, debit] of [['Tournament','10.00','3.00','7.00'],['Spin & Go','2.00','2.00','0.00']]) {
    const handle = (await page.$$('.modal button'));
    const button = (await Promise.all(handle.map(async el => (await el.evaluate(n => n.textContent.trim())) === tab ? el : null))).find(Boolean);
    assert.ok(button,tab);
    await clickReady(button);
    await page.waitForSelector('[aria-label="Paid hosting cost review"]');
    const message = await dismissConfirmation(await page.$('.modal-foot .btn-gold'), tab);
    for (const part of ['Setup tariff: $'+gross,'fee credits cover $'+covered,'service-credit balance debit: $'+debit]) assert.ok(message.includes(part),message);
    console.log(tab, 'confirmation passed');
  }
  await page.locator('.modal-foot .btn-dark').click();
  await open('/contributor');
  const selector = '.creator-journey select';
  for (const width of [1280,390]) {
    await page.setViewport({width,height:950});
    // A resize replaces PageShell's subtree. Don't read the outgoing desktop selector.
    await page.waitForFunction((selector, phone) => {
      const picker = document.querySelector(selector);
      return picker?.options.length === 3 && Boolean(picker.closest('.pshell')) === phone;
    }, {}, selector, width === 390);
    for (const id of ['a','b','c']) {
      await page.select(selector,id);
      const text = await page.$eval('.creator-journey ol', el => el.innerText);
      assert.equal(text.includes('Merged on verified record'), id !== 'c');
      assert.equal(text.includes('Matching plugin ID and PR'), id === 'b');
      assert.equal(text.includes('Configured separately'), id === 'b');
      assert.equal(text.includes('Not published'), id !== 'b');
      assert.ok(await page.$eval(selector, el => el.getBoundingClientRect().right <= innerWidth));
    }
    console.log('Creator submission switching passed', width);
  }
  await page.locator('.th-setup-banner .th-btn-primary').click();
  await page.waitForFunction(() => document.getElementById('creator-submissions')?.getBoundingClientRect().top < innerHeight);
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();
  await sandbox.close();
}
