#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Frames the raw screenshots from capture-docs-screenshots.mjs for the README and guides,
// and draws the repository's social preview card. Run from app/:
//   node tools/frame-docs-screenshots.mjs <raw-folder>
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const WINDOW = { width: 1600, height: 1040 };
const HERO = { width: 1800, height: 1080 };
const PHONES = { width: 1600, height: 1040 };
const SOCIAL = { width: 1280, height: 640 };
const FILM = { width: 1600, height: 900 };
const WINDOWS = ['table', 'omaha-table', 'lobby', 'tournaments', 'casino', 'slots', 'roulette', 'marketplace',
  'organizers', 'club-page', 'organizer-workspace', 'organizer-games', 'creator-workspace'];

const STYLE = `
  * { box-sizing: border-box; margin: 0 }
  body { overflow: hidden; font-family: -apple-system, "Inter", "Helvetica Neue", Arial, sans-serif; color: #f7efe0 }
  .stage { position: relative; width: 100vw; height: 100vh; overflow: hidden; background:
    radial-gradient(60% 70% at 18% 8%, rgba(200, 38, 60, .38), transparent 70%),
    radial-gradient(60% 80% at 88% 96%, rgba(16, 122, 72, .46), transparent 70%),
    radial-gradient(50% 50% at 70% 10%, rgba(242, 196, 92, .16), transparent 70%), #0c0b10 }
  .window { position: absolute; border-radius: 16px; overflow: hidden; background: #000;
    box-shadow: 0 0 0 1.5px rgba(242, 196, 92, .5), 0 40px 90px -20px rgba(0, 0, 0, .9), 0 12px 30px rgba(0, 0, 0, .5) }
  .window img, .phone img { display: block; width: 100%; height: 100% }
  .phone { position: absolute; aspect-ratio: 390 / 844; padding: 10px; border-radius: 52px; background: #17161b;
    box-shadow: 0 0 0 2px #4d4538, 0 0 0 3px rgba(242, 196, 92, .4), 0 40px 80px -16px rgba(0, 0, 0, .95) }
  .phone img { border-radius: 42px }
  .copy { position: absolute; left: 64px; top: 0; bottom: 0; width: 470px; display: flex; flex-direction: column; justify-content: center }
  .copy .logo { width: 330px; margin-bottom: 34px }
  h1 { font-size: 56px; line-height: 1.06; letter-spacing: -.025em; font-weight: 800 }
  h1 em { font-style: normal; color: #f2c45c }
  .film { position: absolute; inset: 0; background: #020705 }
  .film .art { position: absolute; right: 0; top: 0; width: 980px; height: 100%; object-fit: cover; object-position: 50% 34% }
  .film .shade { position: absolute; inset: 0; background: linear-gradient(90deg, #020705 39%, rgba(2, 7, 5, .55) 56%, transparent 74%) }
  .film .copy { left: 90px; width: 640px }
  .film h1 { font-size: 92px }
  .play { display: inline-flex; align-items: center; gap: 22px; margin-top: 46px; font-size: 30px; font-weight: 700 }
  .play i { display: grid; place-items: center; width: 92px; height: 92px; border-radius: 50%; background: #f2c45c; box-shadow: 0 14px 40px rgba(242, 196, 92, .35) }
  .play i::before { content: ''; margin-left: 8px; border-style: solid; border-width: 19px 0 19px 31px; border-color: transparent transparent transparent #14100a }
  p { margin-top: 22px; font-size: 23px; line-height: 1.42; color: #cfc6b4 }`;

const [folder] = process.argv.slice(2);
if (!folder) throw new Error('Name the folder that holds the raw screenshots.');
const raw = path.resolve(folder);
const output = fileURLToPath(new URL('../../docs/images/', import.meta.url));
const brand = fileURLToPath(new URL('../public/assets/brand/', import.meta.url));
const executablePath = process.env.CHROME_PATH || (existsSync(MAC_CHROME) ? MAC_CHROME : '/usr/bin/google-chrome');

const dataUrl = async (file, type) => `data:${type};base64,${(await readFile(file)).toString('base64')}`;
const shot = (name) => dataUrl(path.join(raw, `${name}.webp`), 'image/webp');
const windowAt = (src, style) => `<div class="window" style="${style}"><img src="${src}"></div>`;
const phoneAt = (src, style) => `<div class="phone" style="${style}"><img src="${src}"></div>`;

async function scenes() {
  const [table, phoneTable, phoneLobby, phoneEvents, logo, door] = await Promise.all([
    shot('table'), shot('phone-table'), shot('phone-lobby'), shot('phone-tournaments'),
    dataUrl(path.join(brand, 'openplayers-wordmark.webp'), 'image/webp'),
    dataUrl(path.join(output, 'source/film-door.jpg'), 'image/jpeg'),
  ]);
  const windows = await Promise.all(WINDOWS.map(async (name) => ({
    name, size: WINDOW, html: windowAt(await shot(name), 'left:80px;top:70px;width:1440px;height:900px'),
  })));
  return [...windows,
    { name: 'hero', size: HERO,
      html: windowAt(table, 'left:70px;top:70px;width:1504px;height:940px') + phoneAt(phoneTable, 'right:56px;bottom:44px;width:366px') },
    { name: 'phones', size: PHONES,
      html: phoneAt(phoneLobby, 'left:140px;top:120px;width:400px') + phoneAt(phoneEvents, 'right:140px;top:120px;width:400px')
        + phoneAt(phoneTable, 'left:582px;top:46px;width:436px') },
    { name: 'film', size: FILM, type: 'jpeg',
      html: `<div class="film"><img class="art" src="${door}"><div class="shade"></div><div class="copy"><img class="logo" src="${logo}">`
        + '<h1>Who owns<br><em>the table?</em></h1><div class="play"><i></i>Watch the 60-second film</div></div></div>' },
    { name: 'social-preview', size: SOCIAL, type: 'jpeg',
      html: `<div class="copy"><img class="logo" src="${logo}"><h1>Open-source<br><em>poker, slots<br>and clubs</em></h1>`
        + '<p>Play free, run your own club, or build for one.</p></div>'
        + windowAt(table, 'left:560px;top:84px;width:880px;height:550px') + phoneAt(phoneTable, 'right:44px;bottom:-70px;width:216px;padding:7px;border-radius:34px') },
  ];
}

async function render(browser, { name, size, html, type = 'webp' }) {
  const page = await browser.newPage();
  await page.setViewport({ ...size, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><style>${STYLE}</style><div class="stage">${html}</div>`);
  await page.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
  await page.screenshot({ path: path.join(output, `${name}.${type === 'jpeg' ? 'jpg' : type}`), type, quality: 88 });
  await page.close();
  console.log(`framed ${name}`);
}

await mkdir(output, { recursive: true });
const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  for (const scene of await scenes()) await render(browser, scene);
} finally {
  await browser.close();
}
