#!/usr/bin/env node
// Isolated browser smoke: always starts its own loopback server and disposable DB.
// This script deliberately has no base-URL argument and cannot target production.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

assert.equal(process.argv.length, 2, 'No URL or other command-line arguments are accepted.');
const appDir = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.resolve(process.env.ARTIFACTS_DIR || path.join(appDir, 'artifacts', 'marketplace-browser'));
const temporary = await mkdtemp(path.join(tmpdir(), 'dangg-marketplace-browser-'));
await mkdir(artifacts, { recursive: true });

let server;
let browser;
let currentPage;
let serverLog = '';
let base;
const pageErrors = [];
const completed = [];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function chromePath() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  for (const command of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { return execFileSync('which', [command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
    catch { /* try the next installed browser */ }
  }
  throw new Error('An installed Chrome/Chromium is required (or set CHROME_PATH to its executable).');
}

async function waitUntil(check, message, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await pause(80); }
  throw new Error(message);
}

async function startServer() {
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: appDir,
    env: {
      ...process.env, NODE_ENV: 'development', PORT: '0', GGPOKER_BIND: '127.0.0.1',
      GGPOKER_DATA: path.join(temporary, 'data'), GGPOKER_SEED_DEMO: '1',
      GGPOKER_ADMIN_PASSWORD: 'admin123', GGPOKER_ADMIN_ALLOW: '127.0.0.1/32',
      GGPOKER_PUBLIC_ORIGIN: '', GGPOKER_ADMIN_ORIGIN: '', GGPOKER_ALLOWED_HOSTS: '',
      GGPOKER_MARKETPLACE_ENFORCEMENT: 'enforce',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => { serverLog = (serverLog + chunk).slice(-100000); });
  server.stderr.on('data', (chunk) => { serverLog = (serverLog + chunk).slice(-100000); });
  await waitUntil(() => {
    if (server.exitCode !== null) throw new Error(`Fixture server exited (${server.exitCode}).`);
    const match = serverLog.match(/LISTENING (\d+)/);
    if (!match) return false;
    base = `http://127.0.0.1:${Number(match[1])}`;
    return true;
  }, 'Fixture server did not start.', 25000);
  assert.equal(new URL(base).hostname, '127.0.0.1');
  const response = await fetch(`${base}/healthz`);
  assert.equal(response.status, 200);
}

async function api(endpoint, { token, method = 'GET', body } = {}) {
  assert.ok(endpoint.startsWith('/api/'), 'Only local fixture API paths are permitted.');
  const response = await fetch(base + endpoint, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  assert.ok(response.ok, `${method} ${endpoint}: ${response.status} ${result.error || ''}`);
  return result;
}

async function newPage(context = browser) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  currentPage = page;
  return page;
}

async function clickText(page, selector, text) {
  await page.waitForSelector('.ls', { hidden: true });
  const handle = await page.evaluateHandle((selector, text) => Array.from(document.querySelectorAll(selector)).find((node) => node.textContent.trim() === text), selector, text);
  const element = handle.asElement();
  assert.ok(element, `Missing control: ${selector} / ${text}`);
  await centerClick(element);
  await handle.dispose();
}

async function centerClick(element) {
  await element.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
  await element.click();
}

async function clickSelector(page, selector) {
  await page.waitForSelector('.ls', { hidden: true });
  const element = await page.waitForSelector(selector, { visible: true });
  await centerClick(element);
  await element.dispose();
}

// The product dialog moves focus to its close button one animation frame after it opens
// (Marketplace.tsx). Keys typed before that frame go to the close button once focus moves,
// so the dialog is ready for typing only when that focus has landed.
async function openProductDialog(page, name) {
  await clickText(page, '.mp-product h3 button', name);
  await page.waitForFunction((name) => {
    const dialog = document.querySelector('.mp-modal');
    return dialog?.querySelector('h2')?.textContent === name
      && document.activeElement === dialog.querySelector('[data-dialog-close]');
  }, {}, name);
}

async function replaceInputValue(page, input, value, label) {
  await input.evaluate((node) => node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
  await input.focus();
  await input.evaluate((node) => node.select());
  await page.keyboard.press('Backspace');
  if (value) await input.type(value);
  assert.equal(await input.evaluate((node) => node.value), value, `Field was not filled correctly: ${label}`);
}

async function fill(page, selector, value) {
  const input = await page.waitForSelector(selector, { visible: true });
  await replaceInputValue(page, input, value, selector);
  await input.dispose();
}

async function labeledField(page, label, selector = 'input,textarea,select', labelSelector = 'label.ma-field') {
  const handle = await page.evaluateHandle((label, selector, labelSelector) => Array.from(document.querySelectorAll(labelSelector)).find((node) => node.querySelector('span')?.textContent === label)?.querySelector(selector), label, selector, labelSelector);
  const element = handle.asElement();
  assert.ok(element, `Missing field: ${label}`);
  return element;
}

async function fillField(page, label, value, labelSelector = 'label.ma-field') {
  const input = await labeledField(page, label, 'input,textarea,select', labelSelector);
  await replaceInputValue(page, input, value, label);
  await input.dispose();
}

async function selectField(page, label, value, labelSelector = 'label.ma-field') {
  const input = await labeledField(page, label, 'select', labelSelector);
  await input.select(value);
  await input.dispose();
}

async function clickInside(page, container, heading, text) {
  await page.waitForFunction((container, heading, text) => {
    const card = Array.from(document.querySelectorAll(container)).find((node) => node.querySelector('h3,h4')?.textContent.trim() === heading);
    const button = card && Array.from(card.querySelectorAll('button')).find((node) => node.textContent.trim() === text);
    return button && !button.disabled;
  }, {}, container, heading, text);
  const handle = await page.evaluateHandle((container, heading, text) => {
    const card = Array.from(document.querySelectorAll(container)).find((node) => node.querySelector('h3,h4')?.textContent.trim() === heading);
    return card && Array.from(card.querySelectorAll('button')).find((node) => node.textContent.trim() === text);
  }, container, heading, text);
  const element = handle.asElement();
  assert.ok(element, `Missing ${text} in ${heading}`);
  await centerClick(element); await handle.dispose();
}

async function waitText(page, selector, text) {
  await page.waitForFunction((selector, text) => Array.from(document.querySelectorAll(selector)).some((node) => node.textContent.includes(text)), {}, selector, text);
}

async function commerceStep(page, label) {
  const handle = await page.evaluateHandle((label) => Array.from(document.querySelectorAll('.mf-steps button')).find((node) => node.textContent.trim().endsWith(label)), label);
  const element = handle.asElement();
  assert.ok(element, `Missing commerce step: ${label}`);
  await centerClick(element); await handle.dispose();
}

async function screenshot(page, name, focusSelector) {
  // Background tabs may have a stale compositor surface. Foreground the page
  // and allow layout/paint to settle before recording visual evidence.
  await page.bringToFront();
  if (focusSelector) {
    const target = await page.waitForSelector(focusSelector, { visible: true });
    await target.evaluate((node) => node.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' }));
    await target.dispose();
  }
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // These pages scroll inside the app shell; a document-wide capture does not
  // expand those containers. Targeted evidence records the scrolled viewport.
  await page.screenshot({ path: path.join(artifacts, `${name}.png`), fullPage: !focusSelector });
}

async function assertPublicLayout(page, width) {
  const result = await page.evaluate(() => {
    const blocks = Array.from(document.querySelectorAll('.mp-header-inner,.mp-hero-copy,.mp-product,.mp-search,.mp-filters,.mg-plugin,.mg-publisher-account'));
    return {
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      overflow: blocks.filter((node) => { const r = node.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1; }).map((node) => node.className),
      heading: document.querySelector('#marketplace-title')?.getBoundingClientRect().width || 0,
    };
  });
  assert.equal(result.viewport, width);
  assert.ok(result.document <= width + 1, `Document overflows at ${width}px.`);
  assert.deepEqual(result.overflow, [], `Content overflows at ${width}px.`);
  assert.ok(result.heading > 200, 'Main heading is not visible.');
}

async function run() {
  assert.ok(existsSync(path.join(appDir, 'dist', 'index.html')), 'Build the web client before running the browser smoke.');
  await startServer();
  browser = await puppeteer.launch({
    executablePath: chromePath(), headless: true, pipe: true,
    userDataDir: path.join(temporary, 'browser'), args: ['--disable-dev-shm-usage', '--no-first-run'],
  });
  const owner = await newPage();
  await owner.goto(`${base}/marketplace`, { waitUntil: 'domcontentloaded' });
  await owner.waitForSelector('.mp-product', { visible: true });
  await clickSelector(owner, '#product-gamingo-casino-manager button');
  await waitText(owner, '[aria-label="Gamingo connection status"]', 'Wallet connection: unavailable.');
  await clickSelector(owner, '[data-dialog-close]');
  assert.equal(await owner.$('#login-id'), null, 'Public marketplace unexpectedly requires login.');
  await owner.evaluate(() => {
    localStorage.setItem('ggpoker.rememberPassword', 'legacy-fixture');
    localStorage.setItem('ggpoker.rememberLogin', 'admin');
    sessionStorage.setItem('ggpoker.pendingLogin', '1');
  });
  await owner.reload({ waitUntil: 'domcontentloaded' });
  await owner.waitForSelector('.mp-product', { visible: true });
  const initial = await api('/api/marketplace');
  const management = await api('/api/marketplace/management');
  assert.equal(management.mode, 'enforce');
  const managementIds = management.plugins.map((plugin) => plugin.id);
  for (const id of ['cash-games-manager', 'tournaments-manager', 'spin-and-go-manager']) {
    const plugin = management.plugins.find((entry) => entry.id === id);
    assert.ok(plugin?.implemented, `Expected an implemented organizer plugin: ${id}`);
    assert.equal(initial.products.find((entry) => entry.id === id)?.status, 'available');
    await waitText(owner, '.mg-plugin h4', plugin.name);
  }
  for (const id of ['sit-and-go-manager', 'social-casino-manager']) {
    const plugin = management.plugins.find((entry) => entry.id === id);
    assert.equal(plugin?.implemented, false, 'Planned management must not be advertised as implemented.');
    assert.equal(initial.products.find((entry) => entry.id === id)?.status, 'coming_soon');
    await waitText(owner, '.mg-plugin-planned', plugin.name);
  }
  assert.equal(await owner.$('.mg-publisher-fields'), null, 'Publisher registration unexpectedly accepts an anonymous account.');
  await waitText(owner, '.mg-publisher-account button', 'Sign in');
  completed.push('Implemented/planned organizer offers and authenticated publisher onboarding');
  await assertPublicLayout(owner, 1440);
  await screenshot(owner, 'desktop');
  for (const width of [390, 320]) {
    await owner.setViewport({ width, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await owner.waitForSelector('.mp-product', { visible: true });
    await owner.evaluate(() => { document.querySelector('.marketplace').scrollTop = 0; });
    await assertPublicLayout(owner, width);
    await screenshot(owner, `mobile-${width}`);
    await owner.evaluate(() => document.querySelector('#marketplace-catalog').scrollIntoView());
    await screenshot(owner, `mobile-${width}-catalog`);
  }
  completed.push('Public clean route, refresh and desktop/390px/320px layouts');

  await owner.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
  const sample = initial.products.find(p => p.id === 'club-hosting');
  assert.ok(sample, 'Fixture catalog has no products.');
  await fill(owner, '.mp-search input', sample.name);
  await owner.waitForFunction(() => document.querySelectorAll('.mp-product').length === 1);
  await clickText(owner, '.mp-product h3 button', sample.name);
  await owner.waitForSelector('[role="dialog"]', { visible: true });
  await waitText(owner, '.mp-modal h2', sample.name);
  assert.ok(await owner.$('.mp-modal-signin'), 'Unauthenticated product request should offer login.');
  await owner.keyboard.press('Escape');
  await owner.waitForSelector('[role="dialog"]', { hidden: true });
  assert.equal(await owner.evaluate(() => document.activeElement.textContent.trim()), sample.name, 'Dialog did not restore trigger focus.');
  await fill(owner, '.mp-search input', '');
  await clickText(owner, '.mp-filters button', 'Extensions');
  await owner.waitForFunction(() => Array.from(document.querySelectorAll('.mp-filters button')).some((button) => button.textContent.trim() === 'Extensions' && button.getAttribute('aria-pressed') === 'true'));
  await owner.waitForFunction((expected) => document.querySelectorAll('.mp-product').length === expected, {}, initial.products.filter((p) => p.category === 'extensions').length);
  await clickSelector(owner, '.mp-filters button:first-child');
  completed.push('Search, category filter, product dialog and focus restoration');

  await clickText(owner, '.mp-header-actions button', 'Sign in');
  await owner.waitForSelector('#login-password', { visible: true });
  assert.deepEqual(await owner.evaluate(() => [
    localStorage.getItem('ggpoker.rememberPassword'), sessionStorage.getItem('ggpoker.pendingLogin'),
    document.querySelector('#login-id').value, document.querySelector('#login-password').value,
  ]), [null, null, 'admin', '']);
  await fill(owner, '#login-password', 'admin123');
  await clickSelector(owner, '.login2-cta');
  await owner.waitForSelector('.mp-header-admin', { visible: true });
  assert.match(owner.url(), /marketplace/);
  const adminToken = await owner.evaluate(() => localStorage.getItem('ggpoker.token'));
  assert.ok(adminToken);
  assert.equal(await owner.evaluate(() => localStorage.getItem('ggpoker.rememberPassword')), null);
  await clickSelector(owner, '.mp-header-admin');
  await owner.waitForSelector('.market-admin .ma-product', { visible: true });
  await screenshot(owner, 'admin');
  await owner.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await owner.waitForSelector('.market-admin .ma-product', { visible: true });
  await screenshot(owner, 'admin-mobile', '.ma-tabs');
  await owner.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 1, isMobile: false, hasTouch: false });
  await owner.waitForSelector('.market-admin .ma-product', { visible: true });
  completed.push('UI admin login and return to the marketplace');

  const productName = 'CI Marketplace Offer';
  await clickText(owner, '.ma-toolbar button', '＋ Add product');
  await fillField(owner, 'Product name', productName);
  await fillField(owner, 'Short description', 'Isolated browser fixture for the OpenPlayers organizer catalog.');
  await fillField(owner, 'Full description', 'This fixture exists only in a temporary local database during CI.');
  await selectField(owner, 'Category', 'tools');
  await clickSelector(owner, '.ma-editor button[type="submit"]');
  await owner.waitForSelector('.ma-editor', { hidden: true });
  await waitText(owner, '.ma-product h3', productName);
  let adminData = await api('/api/admin/marketplace', { token: adminToken });
  let product = adminData.products.find((entry) => entry.name === productName);
  assert.equal(product.status, 'draft');
  assert.ok(!(await api('/api/marketplace')).products.some((entry) => entry.id === product.id));
  await clickInside(owner, '.ma-product', productName, 'Edit');
  await selectField(owner, 'Visibility', 'available');
  await clickSelector(owner, '.ma-editor button[type="submit"]');
  await owner.waitForSelector('.ma-editor', { hidden: true });
  await waitUntil(async () => (await api('/api/marketplace')).products.some((entry) => entry.id === product.id), 'Published product is missing from the public catalog.');
  completed.push('UI product creation, draft isolation and publication persistence');

  await clickSelector(owner, '#ma-tab-content');
  await fillField(owner, 'Page title', 'CI verified marketplace');
  await clickSelector(owner, '.ma-content-form button[type="submit"]');
  await waitText(owner, '.ma-notice-success', 'Public content was saved.');
  assert.equal((await api('/api/marketplace')).settings.title, 'CI verified marketplace');
  await owner.reload({ waitUntil: 'domcontentloaded' });
  await owner.waitForSelector('#ma-tab-content', { visible: true });
  await clickSelector(owner, '#ma-tab-content');
  const title = await labeledField(owner, 'Page title');
  assert.equal(await title.evaluate((element) => element.value), 'CI verified marketplace');
  await title.dispose();
  await fillField(owner, 'Page title', 'Unsaved browser draft');

  // The preview intentionally uses noreferrer/noopener; match its local URL,
  // rather than requiring an opener relationship the browser may suppress.
  const newTarget = browser.waitForTarget((target) => target !== owner.target() && target.type() === 'page' && target.url() === `${base}/marketplace`, { timeout: 15000 });
  await clickSelector(owner, '.ma-header-actions a[target="_blank"]');
  const preview = await (await newTarget).page();
  await preview.waitForSelector('.marketplace', { visible: true });
  assert.equal(await owner.evaluate(() => localStorage.getItem('ggpoker.token')), adminToken, 'Public preview deleted the owner session token.');
  assert.equal(await owner.$eval('.ma-content-form input', (element) => element.value), 'Unsaved browser draft');
  await preview.close(); await owner.bringToFront();
  const backDialog = new Promise((resolve) => owner.once('dialog', async (dialog) => { const text = dialog.message(); await dialog.dismiss(); resolve(text); }));
  await owner.evaluate(() => history.back());
  assert.match(await Promise.race([backDialog, pause(10000).then(() => { throw new Error('Dirty Back guard did not ask before navigation.'); })]), /unsaved/i);
  await owner.waitForSelector('.ma-content-form', { visible: true });
  assert.equal(await owner.$eval('.ma-content-form input', (element) => element.value), 'Unsaved browser draft');
  await fillField(owner, 'Page title', 'CI verified marketplace');
  completed.push('Content persistence, new-tab preview and dirty Back protection');

  const memberAuth = await api('/api/auth/register', { method: 'POST', body: { login: 'ci_market_member', nick: 'CI Market Member', password: 'ci-market-fixture-only' } });
  const memberContext = await browser.createBrowserContext();
  const member = await newPage(memberContext);
  await member.evaluateOnNewDocument((token) => {
    localStorage.setItem('ggpoker.token', token);
    sessionStorage.setItem('ggpoker.entered', '1');
  }, memberAuth.token);
  await member.goto(`${base}/marketplace`, { waitUntil: 'domcontentloaded' });
  await member.waitForSelector('#marketplace-account', { visible: true });
  await member.waitForSelector('.mg-publisher-fields', { visible: true });
  await fillField(member, 'Publisher name', 'CI Publisher Company', '.mg-publisher-fields label');
  await selectField(member, 'Profile type', 'company', '.mg-publisher-fields label');
  await fillField(member, 'NervixPay merchant ID', '00000000-0000-4000-8000-00000000c1f1', '.mg-publisher-fields label');
  await clickSelector(member, '.mg-publisher-fields button[type="submit"]');
  await waitText(member, '.mg-publisher-account .mg-status', 'Account under review');
  const publisherAccount = await api('/api/marketplace/publisher', { token: memberAuth.token });
  const publisherId = publisherAccount.publisher.id;
  assert.equal(publisherAccount.publisher.owner_user_id, memberAuth.user.id);
  assert.equal(publisherAccount.publisher.kind, 'company');
  assert.equal(publisherAccount.publisher.status, 'pending');
  assert.equal(publisherAccount.balance.available_cents, 0);
  assert.equal(publisherAccount.submission_enabled, true);
  assert.equal(publisherAccount.checkout_enabled, false);
  await member.reload({ waitUntil: 'domcontentloaded' });
  await waitText(member, '.mg-publisher-account h4', 'CI Publisher Company');
  completed.push('UI publisher registration persists with pending review and isolated commission balance');
  await waitText(member, '.mp-product h3 button', productName);
  await openProductDialog(member, productName);
  await fill(member, '.mp-request-form textarea', 'Browser request, held briefly to test dialog ownership.');
  let intercepted;
  await member.setRequestInterception(true);
  member.on('request', (request) => {
    if (request.url() === `${base}/api/marketplace/requests` && request.method() === 'POST') intercepted = request;
    else void request.continue().catch(() => {});
  });
  await clickSelector(member, '.mp-request-form button[type="submit"]');
  await waitUntil(() => Boolean(intercepted), 'Request was not intercepted.');
  await member.keyboard.press('Escape');
  await openProductDialog(member, sample.name);
  await fill(member, '.mp-request-form textarea', 'Keep this separate draft');
  await intercepted.continue();
  await waitText(member, '.mp-notice-success', productName);
  assert.equal(await member.$eval('.mp-modal h2', (element) => element.textContent), sample.name);
  assert.equal(await member.$eval('.mp-request-form textarea', (element) => element.value), 'Keep this separate draft');
  await member.keyboard.press('Escape');
  await member.setRequestInterception(false);
  member.removeAllListeners('request');
  await member.reload({ waitUntil: 'domcontentloaded' });
  await waitText(member, '.mp-account-list', productName);
  completed.push('Persistent member request and delayed-response dialog regression');

  currentPage = owner;
  await owner.goto(`${base}/marketplace/admin`, { waitUntil: 'domcontentloaded' });
  await owner.waitForSelector('#ma-tab-requests', { visible: true });
  await clickSelector(owner, '#ma-tab-requests');
  await owner.waitForSelector('.ma-request textarea', { visible: true });
  await fill(owner, '.ma-request textarea', 'Fixture approved for browser verification.');
  await clickInside(owner, '.ma-request', productName, 'Approve request');
  await owner.select('select[aria-label="Filter request status"]', 'approved');
  await waitText(owner, '.ma-request h3', productName);
  await clickInside(owner, '.ma-request', productName, 'Prepare access ↗');
  await owner.waitForSelector('.ma-grant', { visible: true });
  await clickSelector(owner, '.ma-grant button[type="submit"]');
  await waitText(owner, '.ma-access-entry', productName);
  await waitUntil(async () => (await api('/api/marketplace/me', { token: memberAuth.token })).entitlements.some((entry) => entry.product_id === product.id && entry.status === 'active'), 'Granted access was not persisted.');
  await member.reload({ waitUntil: 'domcontentloaded' });
  await waitText(member, '.mp-account-list .mp-account-status', 'Granted');
  owner.once('dialog', (dialog) => void dialog.accept());
  await clickInside(owner, '.ma-access-entry', productName, 'Revoke access');
  await waitText(owner, '.ma-access-entry .ma-badge', 'Revoked');
  await member.reload({ waitUntil: 'domcontentloaded' });
  await waitText(member, '.mp-account-list .mp-account-status', 'Revoked');
  await screenshot(owner, 'admin-access');
  completed.push('UI approval, grant/revoke and member-visible persisted status');

  // Select Access explicitly instead of assuming the previous panel stays selected
  // across the member refreshes and screenshot checks above.
  await clickSelector(owner, '#ma-tab-access');
  await owner.waitForSelector('.ma-grant select', { visible: true });
  const manualProducts = await owner.$$eval('.ma-grant select option', (options) => options.map((option) => option.value));
  assert.ok(manualProducts.includes(product.id), 'The existing manual service grant flow disappeared.');
  assert.ok(managementIds.every((id) => !manualProducts.includes(id)), 'Manual access offers a bypass for paid management plugins.');
  await clickSelector(owner, '#ma-tab-plugins');
  await waitText(owner, '.mg-policy strong', 'Paid access required');
  await waitText(owner, '.mg-plugin h4', 'Spin & Go Manager');
  await clickSelector(owner, '#ma-tab-finance');
  await waitText(owner, '.mf-list-item', 'CI Publisher Company');
  await selectField(owner, 'Review decision', 'approved', 'label.mf-field');
  await fillField(owner, 'Reason for decision', 'Disposable browser fixture approval.', 'label.mf-field');
  await clickText(owner, '.mf-main button', 'Record decision');
  await waitText(owner, '.mf-panel-title .mf-status', 'Approved');
  await owner.waitForFunction(() => !document.querySelector('.mf-fieldset')?.disabled);
  await fillField(owner, 'Amount in USD', '20.00', 'label.mf-field');
  await fillField(owner, 'Unique receipt or adjustment reference', 'ci-browser-credit-proof', 'label.mf-field');
  await fillField(owner, 'Transaction hash', `0x${'a1'.repeat(32)}`, '.mf-main label.mf-field');
  await clickSelector(owner, '.mf-main .mf-check input');
  await clickText(owner, '.mf-main button', 'Record credits');
  await waitUntil(async () => (await api('/api/marketplace/publisher', { token: memberAuth.token })).balance.available_cents === 2000, 'UI credit recording did not persist.');
  await owner.waitForFunction(() => !document.querySelector('.mf-fieldset')?.disabled);
  completed.push('Owner plugin enforcement display and UI publisher approval/verified credit recording');

  await clickSelector(owner, '.mf-organizer-credits summary');
  await fillField(owner, 'User ID', String(memberAuth.user.id), '.mf-organizer-credits label.mf-field');
  await fillField(owner, 'Verified amount in USD', '30.00', '.mf-organizer-credits label.mf-field');
  await fillField(owner, 'Unique provider receipt reference', 'ci-organizer-credit-proof', '.mf-organizer-credits label.mf-field');
  await fillField(owner, 'Transaction hash', `0x${'b2'.repeat(32)}`, '.mf-organizer-credits label.mf-field');
  await clickSelector(owner, '.mf-organizer-credits .mf-check input');
  await clickText(owner, '.mf-organizer-credits button', 'Record organizer credits');
  await waitUntil(async () => (await api('/api/marketplace/billing/me', { token: memberAuth.token })).balance_cents === 3000, 'Organizer funding did not reach the separate service-credit account.');
  const serviceAccount = await api('/api/marketplace/billing/me', { token: memberAuth.token });
  assert.equal(serviceAccount.memberships.organizer.active, false, 'Funding must not silently buy membership.');
  assert.equal((await api('/api/marketplace/publisher', { token: memberAuth.token })).balance.available_cents, 2000, 'Service funding changed publisher commission credits.');
  await clickSelector(owner, '.mf-organizer-credits summary');
  completed.push('Organizer funding UI persists service credits separately from publisher credits and membership');


  const spinProduct = initial.products.find((entry) => entry.id === 'spin-and-go-manager');
  await clickSelector(owner, '#ma-tab-catalog');
  await clickInside(owner, '.ma-product', spinProduct.name, 'Edit');
  const pricing = await labeledField(owner, 'Pricing', 'select');
  assert.equal(await pricing.evaluate((element) => Array.from(element.options).some((option) => option.value === 'free')), false);
  await pricing.dispose();
  const currency = await labeledField(owner, 'Currency', 'select');
  assert.equal(await currency.evaluate((element) => element.value), 'USD');
  assert.equal(await currency.evaluate((element) => element.disabled), true);
  await currency.dispose();
  await selectField(owner, 'Pricing', 'one_time');
  await fillField(owner, 'Displayed price', '100');
  await clickSelector(owner, '.ma-editor button[type="submit"]');
  await owner.waitForSelector('.ma-editor', { hidden: true });
  await clickSelector(owner, '#ma-tab-finance');
  await waitText(owner, '.mf-list-item', 'CI Publisher Company');
  await commerceStep(owner, 'Offers');
  await selectField(owner, 'Product', spinProduct.id, 'label.mf-field');
  await selectField(owner, 'Approved publisher', publisherId, 'label.mf-field');
  await clickText(owner, '.mf-main button', 'Link offer');
  await waitText(owner, '.mf-side .mf-list-item', spinProduct.name);
  await owner.waitForFunction(() => !document.querySelector('.mf-fieldset')?.disabled);
  await commerceStep(owner, 'Orders and activations');
  await fillField(owner, 'Buyer user ID', String(memberAuth.user.id), 'label.mf-field');
  await selectField(owner, 'Product', spinProduct.id, 'label.mf-field');
  await clickText(owner, '.mf-main button', 'Reserve commission and order');
  await waitText(owner, '.mf-panel-title .mf-status', 'Awaiting payment');
  const commerceData = await api('/api/admin/marketplace/commerce', { token: adminToken });
  const order = commerceData.orders.find((entry) => entry.product_id === spinProduct.id && entry.buyer_user_id === memberAuth.user.id);
  assert.ok(order, 'UI did not create the intended management order.');
  assert.equal(order.price_cents, 10000);
  assert.equal(order.commission_cents, 2000);
  assert.equal(order.status, 'awaiting_payment');
  assert.equal(commerceData.publishers.find((entry) => entry.id === publisherId).balance.available_cents, 0);
  assert.equal(commerceData.publishers.find((entry) => entry.id === publisherId).balance.reserved_cents, 2000);
  completed.push('Management pricing restrictions and UI offer/order reservation with a 20% credit hold');

  currentPage = member;
  await member.goto(`${base}/#/?game=holdem`, { waitUntil: 'domcontentloaded' });
  await member.locator('.ls-content:not([inert]) .host-table-btn').click();
  await member.locator('input[name="host-economy"][value="organizer"]').click();
  await member.waitForSelector('input[name="host-economy"][value="organizer"]:checked');
  await clickText(member, '.modal .tabs-line button', 'Spin & Go');
  await waitText(member, '.mg-host-access', 'An active paid plugin is required');
  await waitText(member, '.modal', 'Humans only: invite three players.');
  await screenshot(member, 'spin-human-seating', '.modal');
  assert.equal(await member.$eval('.modal-foot .btn-gold', (button) => button.disabled), true, 'An unpaid organizer can create Spin & Go.');
  assert.equal(await member.$eval('#host-spin-stake', (select) => select.value), '5000');
  assert.deepEqual(await member.$$eval('#host-spin-stake option', (options) => options.map((option) => option.value)), ['5000', '10000']);
  await member.keyboard.press('Escape');
  await member.waitForSelector('#host-dialog-title', { hidden: true });

  // Fixture-only evidence: these local API calls do not contact NervixPay or move funds.
  const paymentProof = { providerOrderId: 'ci-browser-payment-order', merchantId: '00000000-0000-4000-8000-00000000c1f1', network: 'polygon', token: 'USDC', amountBaseUnits: '100000000' };
  await api(`/api/admin/marketplace/commerce/orders/${order.id}/payment-binding`, { token: adminToken, method: 'POST', body: paymentProof });
  await api('/api/admin/marketplace/commerce/payments/confirm', { token: adminToken, method: 'POST', body: { ...paymentProof, paymentId: 'ci-browser-payment-receipt', paidAt: new Date().toISOString() } });
  assert.equal((await api('/api/marketplace/publisher', { token: memberAuth.token })).balance.available_cents, 0, 'Commission should consume the reserved credits.');
  await member.locator('.ls-content:not([inert]) .host-table-btn').click();
  await member.locator('input[name="host-economy"][value="organizer"]').click();
  await member.waitForSelector('input[name="host-economy"][value="organizer"]:checked');
  await clickText(member, '.modal .tabs-line button', 'Spin & Go');
  await waitText(member, '.mg-host-access', 'Paid management access active');
  await member.waitForFunction(() => !document.querySelector('.modal-foot .btn-gold')?.disabled);
  await fill(member, '#host-spin-name', 'CI Paid Private Spin');
  await clickText(member, '.modal-foot button', 'Create Spin & Go');
  await waitUntil(async () => (await api('/api/tables/host', { token: memberAuth.token })).tables.some((table) => table.name === 'CI Paid Private Spin'), 'Paid Spin & Go host creation failed.');
  const createdSpin = (await api('/api/tables/host', { token: memberAuth.token })).tables.find((table) => table.name === 'CI Paid Private Spin');
  assert.equal(createdSpin.game, 'spingold');
  assert.equal(createdSpin.seats, 3);
  assert.equal(createdSpin.min_buyin, 5000);
  assert.equal(createdSpin.max_buyin, 5000);
  assert.equal(Boolean((await api('/api/lobby', { token: memberAuth.token })).user.is_admin), false, 'Paid management promoted the organizer to administrator.');
  await member.goto(`${base}/marketplace`, { waitUntil: 'domcontentloaded' });
  await waitText(member, '.mg-plugin .mg-status-active', 'Paid access active');
  await waitText(member, '.mg-publisher-account .mg-status', 'Approved publisher');
  await screenshot(member, 'organizer-paid-access', '.mg-section');
  await screenshot(member, 'publisher-approved', '.mg-publisher');
  completed.push('Unpaid host creation is blocked; paid Spin & Go works with zero publisher credits and no admin promotion');

  currentPage = owner;
  await clickText(owner, '.mf-heading button', 'Refresh');
  await waitText(owner, '.mf-panel-title .mf-status', 'Paid');
  await owner.waitForSelector('#ma-tab-finance[aria-selected="true"]');
  await screenshot(owner, 'admin-finance', '.mf-root');
  assert.equal(await owner.$eval('#ma-tab-finance', (tab) => tab.getAttribute('aria-selected')), 'true', 'Finance was unmounted during its visual capture.');
  assert.deepEqual(pageErrors, [], 'Browser raised uncaught JavaScript errors.');
}

let timeout;
try {
  await Promise.race([run(), new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Marketplace browser smoke exceeded 180 seconds.')), 180000); })]);
  for (const check of completed) console.log(`PASS ${check}`);
  console.log('Marketplace browser smoke passed against a disposable loopback fixture.');
} catch (error) {
  process.exitCode = 1;
  console.error(error.stack || error.message);
  if (currentPage && !currentPage.isClosed()) {
    const diagnostic = await Promise.race([
      currentPage.evaluate(() => ({
        url: location.href,
        query: document.querySelector('.mp-search input')?.value,
        activeFilter: Array.from(document.querySelectorAll('.mp-filters button')).filter((button) => button.getAttribute('aria-pressed') === 'true').map((button) => button.textContent.trim()),
        cards: Array.from(document.querySelectorAll('.mp-product h3')).map((heading) => heading.textContent.trim()),
        body: document.body.innerText.slice(0, 5000),
      })).catch((failure) => ({ error: failure.message })),
      pause(3000).then(() => ({ error: 'Diagnostic DOM read timed out.' })),
    ]);
    console.error('FIXTURE_DIAGNOSTIC', JSON.stringify({ completed, pageErrors, ...diagnostic }));
    await writeFile(path.join(artifacts, 'failure-diagnostic.json'), JSON.stringify({ completed, pageErrors, ...diagnostic }, null, 2));
  }
  if (currentPage && !currentPage.isClosed()) await screenshot(currentPage, 'failure').catch(() => {});
} finally {
  clearTimeout(timeout);
  await writeFile(path.join(artifacts, 'report.json'), JSON.stringify({ completed, pageErrors, ok: process.exitCode !== 1 }, null, 2));
  await writeFile(path.join(artifacts, 'fixture-server.log'), serverLog);
  if (browser) await browser.close().catch(() => {});
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await Promise.race([new Promise((resolve) => server.once('exit', resolve)), pause(3000)]);
    if (server.exitCode === null) server.kill('SIGKILL');
  }
  await rm(temporary, { recursive: true, force: true });
}
