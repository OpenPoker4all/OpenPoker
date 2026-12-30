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
const artifacts = path.resolve(process.env.ARTIFACTS_DIR || path.join(appDir, 'artifacts', 'admin-browser'));
const temporary = await mkdtemp(path.join(tmpdir(), 'openplayers-admin-'));
await mkdir(artifacts, { recursive: true });

let server;
let browser;
let serverLog = '';
let base;
const pageErrors = [];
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
      GGPOKER_PUBLIC_ORIGIN: '', GGPOKER_ADMIN_ORIGIN: '', GGPOKER_ADMIN_TLS_DIR: '', GGPOKER_ALLOWED_HOSTS: '',
      GGPOKER_MARKETPLACE_ENFORCEMENT: process.env.PLAYER_ENTRY === '1' ? 'off' : 'enforce',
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

let page;
try {
  await startServer();
  const { token } = await api('/api/auth/login', { method: 'POST', body: { login: 'admin', password: 'admin123' } });
  browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, pipe: true });
  page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  if (process.env.PLAYER_ENTRY !== '1') await page.evaluateOnNewDocument((value, origin) => { if (location.origin === origin) localStorage.setItem('ggpoker.token', value); }, token, base);
  if (process.env.PLAYER_ENTRY === '1') {
    const { checkPlayerEntry } = await import('./player-entry.mjs');
    await checkPlayerEntry({ page, base, api, token, temporary });
    assert.deepEqual(pageErrors, []);
  } else if (process.env.ADMIN_FLOOR === '1') {
    const { checkFloor } = await import('./admin-floor.mjs');
    await checkFloor({ page, base, artifacts });
    assert.deepEqual(pageErrors, []);
  } else if (process.env.ADMIN_COMMERCE === '1') {
    const { checkCommerce } = await import('./admin-commerce.mjs');
    await checkCommerce({ page, base, api, token });
    assert.deepEqual(pageErrors, []);
  } else if (process.env.ADMIN_MODERATION === '1') {
    const { checkModeration } = await import('./admin-moderation.mjs');
    await checkModeration({ page, base, api, token, artifacts, waitUntil });
    assert.deepEqual(pageErrors, []);
  } else {
    await checkAdmin(token);
  }
} catch (error) {
  console.error(process.env.PLAYER_ENTRY !== '1' && page && await page.evaluate(() => [location.hash, document.body.innerText.slice(0, 450)]), pageErrors);
  throw error;
} finally {
  await browser?.close();
  // The server still writes to its folder while it shuts down, so the folder goes only after it has exited.
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = new Promise((resolve) => server.once('exit', resolve));
    server.kill();
    await exited;
  }
  await rm(temporary, { recursive: true, force: true });
}

async function checkAdmin(token) {
  const failures = new Set();
  const writes = [];
  let heldPublish;
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === base && url.pathname.startsWith('/api/admin/')) {
      const key = url.pathname.slice('/api/admin/'.length);
      if (request.method() === 'POST') writes.push(key);
      if (key === 'sunday-crown/publish') { heldPublish = request; return; }
      if (failures.has(key) && request.method() === 'GET') {
        return request.respond({ status: 503, contentType: 'application/json', body: '{"error":"Fixture unavailable"}' });
      }
    }
    return request.continue();
  });
  const picker = 'select[aria-label="Admin section"]';
  const open = async key => {
    await page.select(picker, key);
    await page.waitForFunction(k => location.hash.endsWith('section=' + k), {}, key);
    await page.waitForNetworkIdle({idleTime: 350});
  };
  const click = async label => {
    await page.evaluate(text => {
      const button = [...document.querySelectorAll('.admin-main button')].find(b => b.innerText.trim().startsWith(text));
      if (!button || button.disabled) throw Error('Unavailable button ' + text);
      button.click();
    }, label);
  };
  const body = () => page.$eval('.admin-main', el => el.innerText);
  await page.setViewport({width: 1440, height: 960});
  await page.goto(base + '/#/admin?section=dashboard');
  await page.waitForSelector(picker);
  if (await page.$(".ls-skip")) await page.click(".ls-skip");
  await page.waitForSelector(".ls-content:not([inert])", {timeout: 20000});
  await page.waitForNetworkIdle({idleTime: 400});
  await open('nervixpay');
  await page.waitForSelector('.admin-main code');
  for (const width of [320, 390, 430]) {
    await page.setViewport({ width, height: 844 });
    await page.waitForSelector(".admin-main .own-card code");
    const dimensions = await page.$eval('.admin-main', main => {
      const code = [...main.querySelectorAll('code')].find(el => el.textContent.includes('/api/webhook'));
      const copy = code.nextElementSibling;
      return [main.scrollWidth - main.clientWidth, code.scrollWidth - code.clientWidth,
        copy.getBoundingClientRect().right <= main.getBoundingClientRect().right];
    });
    assert.deepEqual(dimensions, [0, 0, true], 'Webhook and Copy URL fit at ' + width);
  }
  await page.setViewport({ width: 1440, height: 960 });
  await open('platform');
  failures.add('platform');
  await click('Snapshot all');
  await page.waitForNetworkIdle({idleTime: 350});
  assert.match(await body(), /Recovery snapshots/);
  assert.match(await body(), /Platform.*stale/i);
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /Snapshot failed/);
  failures.clear();
  await click('Refresh');
  await page.waitForNetworkIdle({idleTime: 350});
  assert.doesNotMatch(await body(), /Platform.*stale/i);
  assert.equal(writes.filter(k => k === 'tournaments/snapshot-all').length, 1);
  // Let the real ten-second timer fail without any manual action.
  failures.add('platform');
  await page.waitForSelector('[data-admin-error="Platform"]', {timeout: 14000});
  assert.match(await body(), /Last updated/i);
  failures.clear();
  await page.click('[data-admin-error="Platform"] button');
  await page.waitForSelector('[data-admin-error="Platform"]', {hidden:true});
  await open('users');
  const search = 'input[aria-label="Search users"]';
  assert.ok(await page.$('.admin-users-table tbody tr button'));
  failures.add('users');
  await page.waitForSelector(search, {visible:true});
  await page.click(search);
  await page.type(search, "noSuchPlayer");
  assert.equal(await page.$eval(search, el => el.value), "noSuchPlayer");
  assert.equal(await page.$('.admin-users-table tbody tr button'), null);
  await page.waitForSelector('[data-admin-error="Users"]');
  assert.equal(await page.$('.admin-users-table tbody tr button'), null);
  failures.clear();
  failures.add('stats');
  failures.add('transactions');
  await page.reload();
  await page.waitForSelector('[data-admin-error="Transactions"]');
  await page.waitForSelector('[data-admin-error="Statistics"]');
  await open('tables');
  assert.match(await body(), /Live status unavailable/i);
  assert.doesNotMatch(await body(), /\bIdle\b/i);
  await open('platform');
  assert.match(await body(), /Disk free/i);
  failures.clear();
  await page.click('[data-admin-error="Statistics"] button');
  await page.waitForSelector('[data-admin-error="Statistics"]', {hidden:true});
  await page.click('[data-admin-error="Transactions"] button');
  await page.waitForSelector('[data-admin-error="Transactions"]', {hidden:true});
  failures.add('sunday-crown');
  await open('tournaments');
  await click('Sunday Crown');
  assert.match(await body(), /Sunday Crown.*unavailable/i);
  assert.doesNotMatch(await body(), /0 organizer series configured|No Sunday Crown series enabled/);
  failures.clear();
  await page.click('[data-admin-error="Sunday Crown"] button');
  await page.waitForSelector('[data-admin-error="Sunday Crown"]', {hidden:true});
  assert.match(await body(), /organizer series configured/i);
  failures.add('sunday-crown');
  await click('Publish due Sunday Crowns');
  await waitUntil(() => heldPublish, 'No publish request');
  // Change filters before the older action calls loadAll.
  await page.select(picker, 'users');
  await page.waitForSelector(search);
  await page.type(search, 'admin');
  await page.waitForSelector('.admin-users-table tbody tr button');
  await heldPublish.continue();
  await page.waitForNetworkIdle({idleTime: 450});
  assert.ok(await page.$('.admin-users-table tbody tr button'), 'Late refresh must preserve the new search');
  assert.match(await page.evaluate(() => document.body.innerText), /Sunday Crown events published/i);
  await open('tournaments');
  await page.waitForSelector('[data-admin-error="Sunday Crown"]');
  assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /Publish failed/);
  assert.equal(writes.filter(k => k === 'sunday-crown/publish').length, 1);
  failures.clear();
  // Two clicks on Save before the first answer create one mission, and a form without a name cannot be saved.
  await open('missions');
  await click('+ New mission');
  await page.waitForSelector('.modal-foot .btn-red');
  const nameField = '.modal-backdrop input:not([type=hidden])';
  await page.$eval(nameField, input => { input.focus(); input.select(); });
  await page.keyboard.press('Backspace');
  assert.equal(await page.$eval('.modal-foot .btn-red', button => button.disabled), true, 'A mission without a title cannot be saved');
  await page.type(nameField, 'Clicked twice');
  await page.$eval('.modal-foot .btn-red', button => { button.click(); button.click(); });
  await page.waitForSelector('.modal-foot .btn-red', { hidden: true });
  await page.waitForNetworkIdle({ idleTime: 350 });
  assert.equal(writes.filter(k => k === 'missions').length, 1);
  assert.equal((await api('/api/admin/missions', { token })).missions.filter(m => m.title === 'Clicked twice').length, 1);
  for (const [section, label] of [['tables','table'], ['tournaments','tournament'], ['missions','mission']]) {
    await open(section);
    await click('+ New ' + label);
    const field = '.modal-backdrop input:not([type=hidden])';
    await page.waitForSelector(field);
    await page.type(field, 'Edited');
    const declined = new Promise(resolve => page.once('dialog', async d => { await d.dismiss(); resolve(true); }));
    await page.select(picker, 'dashboard');
    assert.ok(await Promise.race([declined, pause(1000).then(() => false)]));
    assert.ok(await page.$(field));
    page.once('dialog', d => d.accept());
    await open('dashboard');
    assert.equal(await page.$(field), null);
  }
  assert.deepEqual(pageErrors, []);
  console.log('Admin regression checks passed');
  if (process.env.ADMIN_WALKTHROUGH) {
    const sections = await page.$$eval(picker + ' option', options => options.map(o => [o.value, o.textContent]));
    assert.equal(sections.length, 30);
    const results = [];
    const errors = [];
    const pending = new Set();
    page.on('request', request => {
      if (request.url().startsWith(base + '/api/admin/')) pending.add(request);
    });
    page.on('requestfinished', request => pending.delete(request));
    page.on('requestfailed', request => pending.delete(request));
    page.on('response', r => {
      if (r.status() >= 400 && r.url().startsWith(base + '/api/')) errors.push([new URL(r.url()).pathname, r.status()]);
    });
    for (const [device, width, height] of [['desktop', 1440, 960], ['mobile', 390, 844]]) {
      const mobile = device === 'mobile';
      // Changing touch emulation reloads the document. Leave the app first so
      // cancelled reads from the old viewport cannot block the next walkthrough.
      await page.goto(base + '/healthz');
      pending.clear();
      await page.setViewport({ width, height, isMobile: mobile, hasTouch: mobile });
      await page.goto(base + '/#/admin?section=dashboard');
      await page.waitForSelector('.ls-content:not([inert]) .admin-main', {timeout: 20000});
      for (const [key, label] of sections) {
        if (mobile) {
          await page.waitForSelector(picker, {visible:true});
          await page.select(picker, key);
        } else {
          const buttons = await page.$$('.admin-nav button');
          const target = buttons[sections.findIndex(([id]) => id === key)];
          await target.click();
        }
        await page.waitForFunction(k => location.hash.endsWith('section=' + k), {}, key);
        await page.waitForFunction(k => document.querySelector('.admin-mobile-picker select')?.value === k, {}, key);
        await pause(350);
        await waitUntil(() => !pending.size, 'Pending admin reads in ' + key);
        await page.evaluate(() => document.fonts.ready.then(() => true));
        const info = await page.$eval('.admin-main', main => {
          main.scrollTop = 0;
          const controls = [...main.querySelectorAll('button,input,select,textarea,summary,a')].filter(e => e.getClientRects().length);
          return {
            heading: main.querySelector('h1,h2,h3,h4')?.innerText || main.innerText.slice(0,60),
            text: main.innerText.slice(0,200), controls: controls.length,
            overflow: Math.max(0, main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth),
            clipped: [...main.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > main.getBoundingClientRect().right + 2)
              .slice(0, 5).map(el => [el.tagName, el.className, el.innerText?.slice(0, 45)]),
            alerts: [...main.querySelectorAll('[role=alert]')].map(e => e.innerText).filter(Boolean),
          };
        });
        const file = device + '-' + key + '.jpg';
        await page.screenshot({path: path.join(artifacts,file), quality: 82});
        await page.$eval('.admin-main', el => { el.scrollTop = el.scrollHeight; });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await page.$eval('.admin-main', el => { el.scrollTop = 0; });
        results.push({device,key,label,file,...info, errors:errors.splice(0)});
        console.log(device, key, info.heading, info.overflow);
        await writeFile(path.join(artifacts,'results.json'), JSON.stringify(results,null,2));
      }
    }
    assert.equal(results.length, 60);
    assert.ok(results.every(item => item.text && !item.errors.length && !item.text.includes('Fixture unavailable')));
    assert.deepEqual(pageErrors, []);
  }
}
