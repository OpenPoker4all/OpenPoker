#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Retakes the captures behind /presentation (login-ui.webp, poker.mp4 and tournaments.mp4) from the
// current app. Everything shown is disposable sandbox data. Needs ffmpeg. Run from app/:
//   node tools/capture-presentation.mjs [login|poker|tournaments ...]
// Afterwards raise the ?v= numbers in src/pages/presentation. The login run prints the CAPTURE
// boxes for LoginSlide.tsx.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUTPUT = fileURLToPath(new URL('../public/assets/presentation/', import.meta.url));
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const LOGIN = { width: 412, height: 892, deviceScaleFactor: 1100 / 412, isMobile: true, hasTouch: true };
const PHONE = { width: 405, height: 732, deviceScaleFactor: 4 / 3, isMobile: true, hasTouch: true };
const VIDEO = { width: 540, height: 976, fps: 30, crf: 20 };
const PAGE_TIMEOUT_MS = 60_000;
const SETTLE_MS = 2500;
const EVENT_FILL_MS = 45_000;
// Room above the list for the sticky search bar and the category chips.
const CHIPS_PX = 245;
const SERVER = { DANGG_PLAY_ROTATION: '1', GGPOKER_REGISTER_LIMIT_PER_HOUR: '60' };

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Scrolls the page's own list over `ms` with an ease in and out, as a thumb would. */
const glide = (page, selector, top, ms) => page.$eval(selector, (list, target, duration) => new Promise((resolve) => {
  const from = list.scrollTop, distance = Math.min(target, list.scrollHeight - list.clientHeight) - from, start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    list.scrollTop = from + distance * (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
    if (t < 1) requestAnimationFrame(step); else resolve();
  };
  requestAnimationFrame(step);
}), top, ms);

/** Records what `act` does on the page and writes it as a silent, web-ready clip. */
async function record(page, name, act) {
  const folder = await mkdtemp(path.join(tmpdir(), 'openplayers-presentation-'));
  const client = await page.createCDPSession();
  const frames = [], writes = [];
  client.on('Page.screencastFrame', ({ data, sessionId, metadata }) => {
    const file = path.join(folder, `${String(frames.length).padStart(5, '0')}.png`);
    frames.push({ file, at: metadata.timestamp });
    writes.push(writeFile(file, data, 'base64'));
    void client.send('Page.screencastFrameAck', { sessionId });
  });
  try {
    await client.send('Page.startScreencast', { format: 'png', maxWidth: VIDEO.width, maxHeight: VIDEO.height, everyNthFrame: 1 });
    await act();
    const end = Date.now() / 1000;
    await client.send('Page.stopScreencast');
    await Promise.all(writes);
    if (frames.length < 2) throw new Error(`${name}: the browser sent no frames.`);
    const list = frames.map(({ file, at }, index) => `file '${file}'\nduration ${Math.max(.001, (frames[index + 1]?.at ?? end) - at).toFixed(4)}`);
    await writeFile(path.join(folder, 'frames.txt'), [...list, `file '${frames.at(-1).file}'`].join('\n'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(folder, 'frames.txt'),
      '-vf', `scale=${VIDEO.width}:${VIDEO.height}:flags=lanczos,fps=${VIDEO.fps}`, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', String(VIDEO.crf),
      '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(OUTPUT, `${name}.mp4`)]);
    console.log(`${name}.mp4 from ${frames.length} frames`);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function openPage(browser, url, viewport, token) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setUserAgent({ userAgent: ANDROID });
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument((value) => {
    if (value) localStorage.setItem('ggpoker.token', value);
    localStorage.setItem('ggpoker.welcomeSeen', '1');
    sessionStorage.setItem('ggpoker.entered', '1');
  }, token);
  await page.goto(url);
  await page.waitForSelector('.ls', { hidden: true, timeout: PAGE_TIMEOUT_MS });
  await pause(SETTLE_MS);
  return page;
}

/** The login controls alone, on a transparent background; the slide draws the rest live. */
async function captureLogin(browser, sandbox) {
  const page = await openPage(browser, `${sandbox.url}/#/login`, LOGIN);
  await page.waitForSelector('.login2-splash-app', { timeout: PAGE_TIMEOUT_MS });
  await page.addStyleTag({ content: 'html,body,#root,#root *:has(.login2-splash),.login2-splash{background:none!important}.lh-splash{display:none!important}.login2-splash-credit{visibility:hidden}*{animation:none!important}' });
  await page.screenshot({ path: path.join(OUTPUT, 'login-ui.webp'), type: 'webp', quality: 90, omitBackground: true });
  const boxes = await page.evaluate(() => Object.fromEntries([['pill', '.login2-splash-credit'], ['getApp', '.login2-splash-app']].map(([key, selector]) => {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    return [key, { x: Number(x.toFixed(2)), y, w: Number(width.toFixed(2)), h: height }];
  })));
  console.log('login-ui.webp', JSON.stringify(boxes));
}

async function capturePoker(browser, sandbox, token) {
  const page = await openPage(browser, `${sandbox.url}/#/?play=1`, PHONE, token);
  await record(page, 'poker', async () => {
    await pause(1200);
    await glide(page, '.mg', Infinity, 2400);
    await pause(1200);
    await glide(page, '.mg', 0, 2400);
    await pause(1000);
  });
}

async function captureTournaments(browser, sandbox, token) {
  const page = await openPage(browser, `${sandbox.url}/#/tournaments`, PHONE, token);
  const listTop = await page.$eval('.me-list', (list) => list.offsetTop);
  await record(page, 'tournaments', async () => {
    await pause(1600);
    await glide(page, '.me', listTop - CHIPS_PX, 1800);
    await pause(1000);
    await glide(page, '.me', listTop + 500, 2600);
    await pause(800);
    await glide(page, '.me', listTop - CHIPS_PX, 1600);
    await pause(500);
    await page.click('.me-list .me-row');
    await pause(4000);
    await page.keyboard.press('Escape');
    await pause(1200);
    await glide(page, '.me', 0, 1600);
    await pause(1000);
  });
}

const CAPTURES = { login: captureLogin, poker: capturePoker, tournaments: captureTournaments };
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CAPTURES);
const unknown = wanted.filter((name) => !Object.hasOwn(CAPTURES, name));
if (unknown.length) throw new Error(`Unknown capture: ${unknown.join(', ')}. Choose from ${Object.keys(CAPTURES).join(', ')}.`);

const sandbox = await startSandbox({ signal: stopOnSignals(), env: SERVER });
let browser;
try {
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || (existsSync(MAC_CHROME) ? MAC_CHROME : '/usr/bin/google-chrome'), headless: true, args: ['--no-sandbox'] });
  const response = await fetch(`${sandbox.api}/api/auth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: 'presentation', nick: 'Marina', password: 'disposable-presentation' }),
  });
  if (!response.ok) throw new Error(`Could not create the sandbox player (${response.status}).`);
  const { token } = await response.json();
  if (wanted.includes('tournaments')) await pause(EVENT_FILL_MS);
  // One at a time: a recorded page must stay in front to keep its full frame rate.
  for (const name of wanted) await CAPTURES[name](browser, sandbox, token);
} finally {
  await browser?.close();
  await sandbox.close();
}
process.exit();
