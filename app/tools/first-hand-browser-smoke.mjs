#!/usr/bin/env node
// A brand-new phone visitor: landing, a stake, a chair, a hand played, and the same seat and cards
// after a reload and after losing the connection. Accepts no URL; uses a disposable Play Money sandbox.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';

assert.equal(process.argv.length, 2, 'No URL or command-line arguments are accepted.');
const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/first-hand');
await mkdir(artifacts, { recursive: true });

function chromePath() {
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  for (const file of [process.env.CHROME_PATH, mac]) if (file && existsSync(file)) return file;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try { return execFileSync('which', [name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* next */ }
  }
  throw new Error('Chrome/Chromium is required; set CHROME_PATH.');
}

const signal = stopOnSignals();
const sandbox = await startSandbox({ signal });
let browser;
let page;
try {
  browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: ['--no-sandbox'] });
  page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  const errors = [];
  const media = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (/\/assets\/(sounds|music)\//.test(request.url())) media.push(request.url()); });
  await page.setViewport({ width: 360, height: 780, isMobile: true, hasTouch: true });
  const shot = (name) => page.screenshot({ path: path.join(artifacts, `${name}.png`) });
  const click = (selector) => page.locator(selector).setTimeout(15_000).click();
  const cards = () => page.$$eval('.seat.me .pcard', (nodes) => nodes.map((node) => node.getAttribute('aria-label')).join(', '));
  const stack = () => page.$eval('.seat.me .plate .st', (node) => node.textContent.trim());
  const myTurn = () => page.waitForSelector('.action-bar .act-btn', { visible: true, timeout: 45_000 });
  const balance = async () => {
    const token = await page.evaluate(() => localStorage.getItem('ggpoker.token'));
    const response = await fetch(`${sandbox.api}/api/me`, { headers: { authorization: `Bearer ${token}` } });
    const data = await response.json();
    return Number((data.user ?? data).balance);
  };

  // Puppeteer's page calls count as a user gesture, which would let the music start: watch the network only.
  const started = page.waitForRequest((request) => request.url().includes('/api/brand'), { timeout: 30_000 });
  await page.evaluateOnNewDocument(() => {
    const Native = window.WebSocket;
    window.__sockets = [];
    window.WebSocket = class extends Native { constructor(...args) { super(...args); if (String(args[0]).includes('/ws')) window.__sockets.push(this); } };
  });
  await page.goto(sandbox.url, { waitUntil: 'domcontentloaded' });
  await started;
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.deepEqual(media, [], 'no sound or music is downloaded before the first tap');
  await page.waitForSelector('.ls-content:not([inert])');
  assert.equal(await page.$('.ls'), null, 'a new guest can play without skipping an intro');
  await click('.login2-splash-guest');
  await page.waitForSelector('.mg-row', { visible: true });
  const startingWallet = await balance();
  await page.waitForSelector('.mg-now', { visible: true });
  assert.match(await page.$eval('.mg-now', el => el.innerText), /Buy-in.*Play/);
  await shot('0-first-game');
  await click('.mg-watch');
  await page.waitForFunction(() => location.hash.includes('observe=1') && document.querySelector('.seat'));
  assert.equal(await page.$('.seat.me, .buyin-sheet'), null);
  assert.equal(await balance(), startingWallet, 'watching does not buy a seat');
  await page.goto(sandbox.url + '/#/?play=1');
  await page.waitForSelector('.mg-row', { visible: true });
  console.log('✓ Watched the suggested table without spending Play Money');
  await page.evaluate(() => [...document.querySelectorAll('.mg-row')].find((row) => /Hold'em/.test(row.textContent)).click());
  await page.waitForSelector('.ms-row .lob-seatme', { visible: true });
  await shot('1-stakes');
  const before = await balance();
  // The smallest stake a newcomer can sit at.
  await page.evaluate(() => {
    const price = (row) => Number(row.querySelector('.ms-stakes small').textContent.replace(/[^\d.]/g, ''));
    const rows = [...document.querySelectorAll('.ms-row')].filter((row) => row.querySelector('.lob-seatme'));
    rows.sort((a, b) => price(a) - price(b))[0].querySelector('.lob-seatme').click();
  });
  await page.waitForSelector('.buyin-sheet .btn-red', { visible: true });
  const buyin = Number((await page.$eval('.buyin-sheet .btn-red', (node) => node.textContent)).replace(/[^\d.]/g, '')) * 100;
  assert.ok(buyin > 0 && buyin <= before, `buy-in ${buyin} of ${before}`);
  // The sheet slides up: a tap aimed at a moving button lands beside it on a slow machine.
  await page.waitForFunction(() => document.querySelector('.modal-backdrop').getAnimations({ subtree: true }).every((a) => a.playState === 'finished' || a.effect?.getTiming().iterations === Infinity));
  await click('.buyin-sheet .btn-red');
  await page.waitForFunction(() => location.hash.startsWith('#/table/'));
  await page.waitForSelector('.seat.me', { visible: true });
  await myTurn();
  assert.equal(await balance(), before - buyin, 'taking a seat spends exactly the buy-in on the button');
  await shot('2-first-hand');
  console.log('✓ From the landing page to a dealt hand, for the shown buy-in');

  const hand = await cards();
  assert.match(hand, /^\S+ of \S+, \S+ of \S+$/, 'two cards are dealt');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.seat.me .pcard', { visible: true, timeout: 20_000 });
  assert.equal(await cards(), hand, 'a reload returns the same hand');
  assert.equal(await balance(), before - buyin, 'a reload never buys in again');
  console.log('✓ Reload in the middle of a hand keeps the seat, the cards and the balance');

  await myTurn();
  const callButton = await page.evaluateHandle(() => [...document.querySelectorAll('.action-bar .act-btn')].find((node) => /call|check/i.test(node.textContent)));
  const turnStack = await stack();
  const calls = /call/i.test(await callButton.evaluate((node) => node.textContent));
  // The bar pops in: a tap aimed at a moving button lands beside it on a slow machine.
  await page.waitForFunction(() => document.querySelector('.action-bar').getAnimations({ subtree: true }).every((a) => a.playState === 'finished' || a.effect?.getTiming().iterations === Infinity));
  await callButton.asElement().click();
  if (calls) await page.waitForFunction((old) => document.querySelector('.seat.me .plate .st')?.textContent.trim() !== old, { timeout: 10_000 }, turnStack);
  console.log(`✓ ${calls ? 'Call' : 'Check'} is accepted${calls ? ' and leaves the stack' : ''}`);

  // Offline emulation leaves an open socket alone, so the page's own sockets are closed with the network off.
  const seatBefore = page.url();
  const opened = await page.evaluate(() => window.__sockets.length);
  assert.ok(opened > 0, 'the table uses a socket');
  await page.setOfflineMode(true);
  await page.evaluate(() => window.__sockets.forEach((socket) => socket.close()));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  await page.setOfflineMode(false);
  await page.waitForFunction((count) => window.__sockets.slice(count).some((socket) => socket.readyState === 1), { timeout: 20_000 }, opened);
  await page.waitForSelector('.seat.me', { visible: true, timeout: 20_000 });
  assert.equal(page.url(), seatBefore);
  assert.equal(await balance(), before - buyin, 'reconnecting never buys in again');
  await myTurn();
  await shot('3-after-reconnect');
  console.log('✓ Back after a lost connection, with the next decision on screen');

  // Two quick taps: the second lands while the new page is still fading in, and must count.
  await page.goto(`${sandbox.url}/#/?play=1`);
  await page.waitForSelector('.mg-row', { visible: true });
  const spot = async (name) => page.evaluate((label) => {
    const box = [...document.querySelectorAll('nav button, nav a')].filter((node) => node.textContent.trim() === label && node.offsetWidth).at(-1).getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2];
  }, name);
  const [first, second] = [await spot('Tournaments'), await spot('Casino')];
  await page.touchscreen.tap(...first);
  await page.waitForFunction(() => location.hash.startsWith('#/tournaments'));
  await page.touchscreen.tap(...second);
  await page.waitForFunction(() => location.hash.startsWith('#/casino'), { timeout: 3000 });
  console.log('✓ A second tap counts while the new page is still fading in');

  await page.goto(`${sandbox.url}/#/?play=1&game=holdem`);
  await page.waitForSelector('.ms-item', { visible: true });
  const names = await page.$$eval('.ms-stakes b', (nodes) => nodes.map((node) => node.textContent));
  assert.equal(new Set(names).size, names.length, 'each stake is listed once');
  assert.ok(names.length <= 8, `a short list of stakes, not every table: ${names.length}`);
  await click('.ms-main');
  await page.waitForSelector('.ms-item.open .mt-row', { visible: true });
  for (const width of [320, 360, 430]) {
    await page.setViewport({ width, height: 780, isMobile: true, hasTouch: true });
    const cut = await page.$$eval('.ms-stakes b, .ms-item .mt-chip:not(.mt-max):not(.mt-ante)', (nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.textContent));
    assert.deepEqual(cut, [], `nothing is cut off at ${width}px`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}px`);
  }
  await shot('4-stakes');
  console.log('✓ One row per stake, tables one tap away, nothing cut off from 320 to 430px');

  // Someone who only watches: a table with only bots says why it is still, and deals once they sit.
  const guest = await (await fetch(`${sandbox.api}/api/auth/guest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
  const { tables } = await (await fetch(`${sandbox.api}/api/lobby`)).json();
  const quiet = tables.find((row) => row.game === 'holdem' && !row.private && !row.owner_id && !row.chip_economy && row.players > 0 && row.players === row.bots);
  assert.ok(quiet, 'the sandbox has a table with only bots');
  const context = await browser.createBrowserContext();
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewport({ width: 320, height: 640, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument((token) => {
    localStorage.setItem('ggpoker.token', token);
    localStorage.setItem('ggpoker.welcomeSeen', '1');
    sessionStorage.setItem('ggpoker.entered', '1');
  }, guest.token);
  await page.goto(`${sandbox.url}/#/table/${encodeURIComponent(quiet.id)}?observe=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.ls-content:not([inert])');
  await page.waitForSelector('.deal-invite', { visible: true });
  assert.equal(await page.$('.pot-label'), null, 'no empty pot next to the invitation');
  const covered = await page.evaluate(() => {
    const box = document.querySelector('.deal-invite').getBoundingClientRect();
    const hits = [...document.querySelectorAll('.seat .plate, .seat .avatar, .take-seat')].filter((node) => {
      const other = node.getBoundingClientRect();
      return other.width && other.left < box.right - 1 && other.right > box.left + 1 && other.top < box.bottom - 1 && other.bottom > box.top + 1;
    });
    return hits.map((node) => node.className);
  });
  assert.deepEqual(covered, [], 'the invitation covers no seat at 320px');
  await shot('5-waiting-table');
  assert.equal(await balance(), Number(guest.user.balance), 'watching is free');
  await click('.spectator-actions .btn-red');
  await page.waitForSelector('.seat.me', { visible: true });
  await page.waitForSelector('.seat.me .pcard', { visible: true });
  assert.equal(await page.$('.deal-invite'), null, 'the invitation leaves once the cards are out');
  assert.equal(await balance(), Number(guest.user.balance) - quiet.min_buyin, 'sitting down costs one buy-in');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.seat.me', { visible: true });
  assert.equal(await page.$('.deal-invite'), null);
  assert.equal(await balance(), Number(guest.user.balance) - quiet.min_buyin, 'coming back costs nothing');
  console.log('✓ A table with only bots says it deals when you sit, and does');
  assert.deepEqual(errors, []);
} catch (error) {
  await page?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  const seen = await page?.evaluate(() => `${location.hash} | ${document.body.innerText.replace(/\s+/g, ' ').slice(0, 600)}`).catch(() => 'page gone');
  console.error('On screen when it failed:', seen);
  throw error;
} finally {
  await browser?.close();
  await sandbox.close();
}
