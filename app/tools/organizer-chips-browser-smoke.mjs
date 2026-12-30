// SPDX-License-Identifier: AGPL-3.0-only
// The browser and API operate exclusively on this disposable loopback fixture.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { startServer, writeFixture } from '../server/test-helpers.js';

const artifacts = path.resolve('artifacts/marketplace-browser');
const panel = 'section[aria-label="Organizer Cash Chips"]';
const errors = [];
let srv, browser, currentPage;
const check = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const post = async (route, token, body) => check(await srv.post(route, { token, body }));
async function click(page, scope, text) {
  await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
  await page.waitForFunction((scope, text) => [...document.querySelectorAll(`${scope} button`)].some((b) => b.textContent.trim() === text && !b.disabled), {}, scope, text);
  const handle = await page.evaluateHandle((scope, text) => [...document.querySelectorAll(`${scope} button`)].find((b) => b.textContent.trim() === text && !b.disabled), scope, text);
  await handle.asElement().evaluate((b) => b.scrollIntoView({ block: 'center' }));
  await handle.asElement().click(); await handle.dispose();
}
async function text(page, value) { await page.waitForFunction((selector, value) => document.querySelector(selector)?.textContent.includes(value), {}, panel, value); }
async function input(page, selector, value) {
  const field = await page.waitForSelector(selector);
  await field.evaluate((el, nextValue) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, nextValue);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, String(value));
  assert.equal(await field.evaluate((el) => el.value), String(value));
}
async function pageFor(token) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage(); currentPage = page; page.setDefaultTimeout(15000);
  await page.setViewport({ width: 1280, height: 1000 });
  page.on('dialog', (dialog) => dialog.accept()); page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluateOnNewDocument((token) => {
    localStorage.setItem('ggpoker.token', token); sessionStorage.setItem('ggpoker.entered', '1');
    window.__externalCheckoutAttempts = [];
    window.open = (url, target, features) => { window.__externalCheckoutAttempts.push({ url: String(url), target, features }); return null; };
  }, token);
  await page.goto(`${srv.base}/marketplace`); await page.waitForSelector('.ls-content:not([inert])');
  await page.waitForSelector(panel); return page;
}
try {
  await fs.mkdir(artifacts, { recursive: true });
  srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_PLAYER_CHIP_SALES: 'on', GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'on', GGPOKER_FUNDING_LINK_1000: '00000000-0000-4000-8000-000000000010', GGPOKER_FUNDING_LINK_2500: '00000000-0000-4000-8000-000000000025', GGPOKER_FUNDING_LINK_5000: '00000000-0000-4000-8000-000000000050', GGPOKER_FUNDING_MERCHANT: 'Fixture merchant', GGPOKER_FUNDING_ACCOUNT: 'Fixture account' } });
  const admin = await srv.login('admin', 'admin123');
  const owner = await post('/api/auth/register', null, { login: 'chips_browser_owner', nick: 'ChipBrowserOwner', password: 'browser-chip-password' });
  const recipient = await post('/api/auth/register', null, { login: 'chips_browser_player', nick: 'ChipBrowserPlayer', password: 'browser-chip-password' });
  await post('/api/admin/marketplace/billing/credits', admin, { userId: owner.user.id, amountCents: 10000, reference: 'browser-chip-funding' });
  const executablePath = process.env.CHROME_PATH || execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim();
  browser = await puppeteer.launch({ executablePath, headless: true, args: ['--disable-dev-shm-usage', '--no-first-run'] });
  const ownerPage = await pageFor(owner.token);
  const billing = 'section[aria-label="Organizer credits and services"]';
  const funding = 'section[aria-label="Manual service credit funding"]';
  await ownerPage.waitForSelector(funding);
  assert.deepEqual(await ownerPage.evaluate(() => window.__externalCheckoutAttempts), [], 'Funding UI navigated before an explicit click.');
  const fundingButtons = await ownerPage.$$(`${funding} button`);
  assert.equal(fundingButtons.length, 3);
  await fundingButtons[0].click();
  const checkoutAttempt = await ownerPage.evaluate(() => window.__externalCheckoutAttempts[0]);
  const checkoutUrl = new URL(checkoutAttempt.url);
  assert.equal(checkoutUrl.origin + checkoutUrl.pathname, 'https://nervixpay.live/l/00000000-0000-4000-8000-000000000010');
  assert.equal(checkoutUrl.searchParams.get('ref'), `openpoker:user:${owner.user.id}`);
  assert.equal(checkoutUrl.searchParams.has('reference'), false);
  assert.equal(checkoutAttempt.target, '_blank');
  assert.match(await ownerPage.$eval(funding, (node) => node.textContent), /A person checks each payment before the credits appear/);
  assert.equal(new URL(ownerPage.url()).origin, srv.base);
  assert.equal((await ownerPage.browser().pages()).some((page) => page.url().startsWith('https://nervixpay.live/')), false, 'Smoke must not open an external payment page.');
  await ownerPage.waitForFunction((scope) => [...document.querySelectorAll(`${scope} article`)].some((a) => a.querySelector('strong')?.textContent === 'Organizer' && a.querySelector('button') && !a.querySelector('button').disabled), {}, billing);
  const subscribe = await ownerPage.evaluateHandle((scope) => [...document.querySelectorAll(`${scope} article`)].find((a) => a.querySelector('strong')?.textContent === 'Organizer').querySelector('button'), billing);
  await subscribe.asElement().evaluate((button) => button.scrollIntoView({ block: 'center' }));
  await subscribe.asElement().click(); await subscribe.dispose();
  await ownerPage.waitForFunction((scope) => document.querySelector(scope)?.textContent.includes('Membership updated.'), {}, billing);
  await click(ownerPage, panel, 'Refresh'); await text(ownerPage, '100,000 Cash Chips');
  await ownerPage.goto(`${srv.base}/#/?game=holdem`); await ownerPage.waitForSelector('.ls-content:not([inert])');
  await ownerPage.waitForSelector('.host-table-btn'); await ownerPage.click('.host-table-btn');
  await ownerPage.locator('input[name="host-economy"][value="organizer"]').click();
  await ownerPage.waitForSelector('input[name="host-economy"][value="organizer"]:checked');
  await ownerPage.waitForSelector('#host-rake-percent');
  assert.deepEqual(await ownerPage.$$eval('#host-rake-percent option', (options) => options.map((option) => option.value)), ['1', '2', '3', '4', '5']);
  await input(ownerPage, '.modal input[maxlength="40"]', 'Browser Rake Cash');
  await ownerPage.select('#host-rake-percent', '3');
  await input(ownerPage, '#host-rake-cap', '25');
  await click(ownerPage, '.modal-foot', 'Create table');
  await ownerPage.waitForSelector('.mp-rake-form');
  assert.equal(new URL(ownerPage.url()).hash, '#/organiser?tab=my-tables');
  let cash = check(await srv.get('/api/marketplace/billing/me', { token: owner.token })).tables.find((table) => table.name === 'Browser Rake Cash');
  assert.equal(cash.rakePercent, 3); assert.equal(cash.rakeCap, 25);
  await ownerPage.select('.mp-rake-form select', '2');
  await input(ownerPage, '.mp-rake-form input', '7');
  await click(ownerPage, '.mp-rake-form', 'Save rake');
  await ownerPage.waitForFunction((scope) => document.querySelector(scope)?.textContent.includes('Rake saved.'), {}, billing);
  await ownerPage.reload(); await ownerPage.waitForSelector('.ls-content:not([inert])'); await ownerPage.waitForSelector('.mp-rake-form');
  assert.equal(await ownerPage.$eval('.mp-rake-form select', (el) => el.value), '2');
  assert.equal(await ownerPage.$eval('.mp-rake-form input', (el) => el.value), '7');
  // Fixture-only legacy hours: real payment and checkout services are never contacted.
  // The server's billing tick takes the write lock every second while this script writes;
  // writeFixture waits for it, where a bare connection fails with "database is locked".
  writeFixture(srv.dataDir, (db) => {
    const insertHour = db.prepare("INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,resource_id,created_at) VALUES (?,'cash_hour',-500,?,'historical-fixture',datetime('now'))");
    for (let i = 1; i <= 50; i++) insertHour.run(owner.user.id, `browser-historical-hour-${i}`);
  });
  await ownerPage.reload(); await ownerPage.waitForSelector('.ls-content:not([inert])'); await ownerPage.waitForSelector('[aria-label="Cash hourly rate"]');
  const formattedFour = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(4);
  assert.match(await ownerPage.$eval('[aria-label="Cash hourly rate"]', (el) => el.textContent), /Paid hours: 50/);
  await click(ownerPage, billing, `Start (${formattedFour})`);
  await ownerPage.waitForFunction(() => document.querySelector('.mp-rake-form select')?.disabled);
  let billingAccount = check(await srv.get('/api/marketplace/billing/me', { token: owner.token }));
  assert.equal(billingAccount.cash_usage.paid_hours, 51);
  assert.equal(billingAccount.ledger.find((entry) => entry.kind === 'cash_hour').amount_cents, -400);
  await click(ownerPage, billing, 'Stop');
  await ownerPage.waitForFunction(() => document.querySelector('.mp-rake-form select')?.disabled === false);
  await ownerPage.setViewport({ width: 390, height: 844 });
  // Resizing can remount the organizer panel. Measure a complete mobile form in one DOM read.
  const mobileRake = await ownerPage.waitForFunction(() => {
    const form = document.querySelector('form[aria-label="Rake for Browser Rake Cash"]');
    if (innerWidth !== 390 || !form?.getClientRects().length) return false;
    const controls = ['input', 'select', 'button'].map(selector => form.querySelector(selector));
    if (!controls.every(control => control?.getClientRects().length)) return false;
    form.scrollIntoView({ block: 'center' });
    return {
      fits: controls.every(control => { const bounds = control.getBoundingClientRect(); return bounds.left >= 0 && bounds.right <= innerWidth; }),
      pageFits: document.documentElement.scrollWidth <= innerWidth + 1,
    };
  });
  const layout = await mobileRake.jsonValue();
  assert.ok(layout.fits, 'Rake inputs overflow mobile width');
  assert.ok(layout.pageFits, 'Rake controls overflow mobile width');
  await ownerPage.screenshot({ path: path.join(artifacts, 'organizer-rake-mobile.png'), fullPage: true });
  await ownerPage.setViewport({ width: 1280, height: 1000 });
  await ownerPage.goto(`${srv.base}/#/table/${cash.id}?observe=1`); await ownerPage.waitForSelector('.ls-content:not([inert])');
  await ownerPage.waitForFunction(() => [...document.querySelectorAll('.table-topbar .pill')].some((el) => el.textContent.includes('Rake 2%') && el.textContent.includes('7 Cash Chips/hand')));
  await ownerPage.screenshot({ path: path.join(artifacts, 'organizer-rake-table.png'), fullPage: true });
  await ownerPage.goto(`${srv.base}/marketplace`); await ownerPage.waitForSelector('.ls-content:not([inert])'); await ownerPage.waitForSelector(panel);
  console.log('PASS Cash rake creation/edit/persistence, table disclosure, mobile layout and discounted hour 51 at $4 in Chrome');
  await click(ownerPage, panel, 'Buy packs'); await text(ownerPage, '110,000 Cash Chips');
  await input(ownerPage, `${panel} form:nth-of-type(2) input[type=number]:first-of-type`, recipient.user.id);
  const transferInputs = await ownerPage.$$(`${panel} form:nth-of-type(2) input`);
  assert.equal(transferInputs.length, 2); await transferInputs[1].type('10000');
  await click(ownerPage, panel, 'Transfer'); await text(ownerPage, 'Cash Chips transferred.');
  const recipientAccount = check(await srv.get('/api/marketplace/chips/me', { token: recipient.token }));
  assert.equal(recipientAccount.balances.find((b) => b.organizer_id === owner.user.id).balance, 10000);
  await ownerPage.goto(`${srv.base}/#/?host=tournament&economy=organizer`); await ownerPage.waitForSelector('.ls-content:not([inert])');
  await ownerPage.waitForSelector('input[name="host-economy"]:checked');
  assert.equal(await ownerPage.$eval('input[name="host-economy"]:checked', node => node.value), 'organizer');
  await input(ownerPage, '.modal input[maxlength="60"]', 'Browser Cash Chip Cup');
  await input(ownerPage, 'input[aria-label="Maximum tournament players"]', 6);
  assert.equal(await ownerPage.$eval('input[name="host-entry"]', node => node.checked), true, 'Free entry is the default');
  await ownerPage.locator('label:nth-of-type(2) > input[name="host-entry"]').click();
  await click(ownerPage, '.modal-foot', 'Create tournament');
  const manager = 'section[aria-label="Tournament Manager"]';
  await ownerPage.waitForFunction(scope => document.querySelector(scope)?.textContent.includes('Browser Cash Chip Cup'), {}, manager);
  assert.equal(new URL(ownerPage.url()).hash, '#/organiser?tab=my-tables');
  const event = check(await srv.get('/api/tournaments/host', { token: owner.token })).tournaments.find(t => t.name === 'Browser Cash Chip Cup');
  assert.equal(event.max_players, 6); assert.equal(event.late_reg, 0);
  assert.match(await ownerPage.$eval(manager, node => node.textContent), /0 \/ 6 entrants/);
  const inviteField = `${manager} input[aria-label="Invite for Browser Cash Chip Cup"]`;
  assert.equal(await ownerPage.$(inviteField), null);
  await click(ownerPage, manager, 'Show tournament invite');
  await ownerPage.waitForSelector(inviteField);
  const inviteUrl = new URL(await ownerPage.$eval(inviteField, node => node.value));
  const params = new URLSearchParams(inviteUrl.hash.split('?')[1]);
  assert.equal(params.get('id'), event.id);
  assert.ok(params.get('invite'));
  await ownerPage.locator('.ow-tabs a[href="#/organiser?tab=my-tables"]').click();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await ownerPage.setViewport({ width, height: 1000 });
    await ownerPage.waitForFunction(phone => !!document.querySelector('.pshell') === phone, {}, width <= 760);
    await ownerPage.waitForFunction(scope => document.querySelector(scope)?.textContent.includes('Browser Cash Chip Cup'), {}, manager);
    await ownerPage.$eval(manager, node => node.scrollIntoView({ block: 'start' }));
    const layout = await ownerPage.$eval(manager, node => ({ width: node.clientWidth, scroll: node.scrollWidth, overflowing: [...node.querySelectorAll('*')].filter(child => child.getBoundingClientRect().right > node.getBoundingClientRect().right + 1).map(child => ({ tag: child.tagName, class: child.className, width: child.getBoundingClientRect().width })) }));
    assert.ok(layout.scroll <= layout.width + 1, `Tournament Manager overflow at ${width}: ${JSON.stringify(layout)}`);
    if ([390, 1440].includes(width)) await ownerPage.screenshot({ path: path.join(artifacts, `tournament-manager-${width}.png`), fullPage: true });
  }

  const playerPage = await pageFor(recipient.token);
  await text(playerPage, '10,000 Cash Chips'); await text(playerPage, 'Browser Cash Chip Cup');
  await click(playerPage, panel, 'Buy ticket'); await text(playerPage, 'Ticket issued.');
  await click(playerPage, panel, 'Register ticket'); await text(playerPage, 'Ticket registered for the tournament.');
  assert.equal(check(await srv.get('/api/marketplace/chips/me', { token: recipient.token })).tickets.find((t) => t.tournament_id === event.id).state, 'redeemed');
  await playerPage.screenshot({ path: path.join(artifacts, 'organizer-chip-tickets.png'), fullPage: true });
  await playerPage.setViewport({ width: 390, height: 844 });
  await text(playerPage, 'Cash Chips');
  assert.ok(await playerPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Cash Chip page overflows mobile width');
  await playerPage.screenshot({ path: path.join(artifacts, 'organizer-chip-mobile.png'), fullPage: true });
  await click(ownerPage, manager, 'Cancel tournament');
  await ownerPage.waitForFunction(scope => document.querySelector(scope)?.textContent.includes('No hosted tournaments yet.'), {}, manager);
  const refunded = check(await srv.get('/api/marketplace/chips/me', { token: recipient.token }));
  assert.equal(refunded.balances.find(row => row.organizer_id === owner.user.id).balance, 10000);
  assert.equal(refunded.tickets.find(ticket => ticket.tournament_id === event.id).state, 'refunded');
  console.log('PASS Tournament Manager creation, capacity, freezeout terms, responsive controls and cancellation refund');
  await ownerPage.goto(`${srv.base}/#/?host=spin&economy=organizer`); await ownerPage.waitForSelector('.ls-content:not([inert])');
  await input(ownerPage, '#host-spin-name', 'Browser Spin Cup');
  await click(ownerPage, '.modal-foot', 'Create Spin & Go');
  const spinManager = 'section[aria-label="Spin & Go Manager"]';
  await ownerPage.waitForFunction(scope => document.querySelector(scope)?.textContent.includes('Browser Spin Cup'), {}, spinManager);
  assert.equal(new URL(ownerPage.url()).hash, '#/organiser?tab=my-tables');
  assert.match(await ownerPage.$eval(spinManager, node => node.textContent), /Pool 15,000 Cash Chips · Rake 750 Cash Chips \(5%\) · Winner prize 14,250 Cash Chips/);
  const spinRake = `${spinManager} form[aria-label="Spin rake for Browser Spin Cup"]`;
  await ownerPage.select(`${spinRake} select`, '2');
  await click(ownerPage, spinRake, 'Save rake');
  await ownerPage.waitForFunction(scope => document.querySelector(scope)?.textContent.includes('Spin rake saved.'), {}, billing);
  await ownerPage.waitForFunction(scope => document.querySelector(scope)?.textContent.includes('Winner prize 14,700 Cash Chips'), {}, spinManager);
  const spinTable = check(await srv.get('/api/marketplace/billing/me', { token: owner.token })).tables.find(t => t.name === 'Browser Spin Cup');
  assert.equal(spinTable.rakePercent, 2);
  await ownerPage.goto(`${srv.base}/#/table/${encodeURIComponent(spinTable.id)}?observe=1`); await ownerPage.waitForSelector('.ls-content:not([inert])');
  await ownerPage.waitForFunction(() => document.body.textContent.includes('Pooled prize 14,700 Cash Chips'));
  assert.equal(await ownerPage.$('.spin-wheel'), null);
  await ownerPage.goto(`${srv.base}/#/organiser?tab=my-tables`); await ownerPage.waitForSelector('.ls-content:not([inert])');
  await ownerPage.waitForSelector(spinManager);
  await click(ownerPage, spinManager, 'Buy entry ticket');
  await ownerPage.locator('.ow-tabs a[href="#/organiser?tab=transfers"]').click();
  await click(ownerPage, panel, 'Refresh');
  const spinTickets = 'section[aria-label="Spin entry tickets"]';
  await ownerPage.waitForSelector(`${spinTickets} input[type=number]`);
  await input(ownerPage, `${spinTickets} input[type=number]`, recipient.user.id);
  await click(ownerPage, spinTickets, 'Transfer Spin ticket');
  await click(playerPage, panel, 'Refresh');
  await playerPage.waitForFunction((scope, id) => document.querySelector(scope)?.textContent.includes(id), {}, spinTickets, spinTable.id);
  await click(playerPage, spinTickets, 'Refund unused ticket');
  assert.equal(check(await srv.get('/api/marketplace/chips/me', { token: recipient.token })).balances.find(row => row.organizer_id === owner.user.id).balance, 15000);
  await ownerPage.locator('.ow-tabs a[href="#/organiser?tab=my-tables"]').click();
  for (const width of [320, 390, 768, 1024, 1440]) {
    await ownerPage.setViewport({ width, height: 1000 });
    await ownerPage.waitForFunction(phone => !!document.querySelector('.pshell') === phone, {}, width <= 760);
    await ownerPage.waitForFunction(scope => document.querySelector(scope)?.textContent.includes('Browser Spin Cup'), {}, spinManager);
    await ownerPage.$eval(spinManager, node => node.scrollIntoView({ block: 'start' }));
    assert.ok(await ownerPage.$eval(spinManager, node => node.scrollWidth <= node.clientWidth + 1), `Spin Manager overflow at ${width}`);
    if ([390, 1440].includes(width)) await ownerPage.screenshot({ path: path.join(artifacts, `spin-manager-${width}.png`), fullPage: true });
  }
  await click(ownerPage, spinManager, 'Close empty table');
  await ownerPage.waitForFunction(scope => document.querySelector(scope)?.textContent.includes('No hosted Spin & Go tables yet.'), {}, spinManager);
  console.log('PASS Spin Manager creation, pooled payout/rake editing, ticket transfer/refund, five widths and table closure');
  assert.deepEqual(errors, []);
  console.log('PASS Cash Chip membership grant, pack purchase, scoped transfer and ticket redemption in Chrome; mobile layout');
  await fs.writeFile(path.join(artifacts, 'organizer-chip-report.json'), JSON.stringify({ ok: true, errors }));
} catch (error) {
  process.exitCode = 1; console.error(error);
  if (currentPage) { console.error('CHIP_DIAGNOSTIC', await currentPage.evaluate(() => document.body.innerText.slice(-12000)).catch(String)); await currentPage.screenshot({ path: path.join(artifacts, 'organizer-chip-failure.png'), fullPage: true }).catch(() => {}); }
  await fs.writeFile(path.join(artifacts, 'organizer-chip-report.json'), JSON.stringify({ ok: false, errors, error: String(error) }));
} finally {
  await browser?.close();
  if (srv) { await srv.stop(); await fs.rm(srv.dataDir, { recursive: true, force: true }); }
}
