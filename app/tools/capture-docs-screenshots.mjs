#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Takes the screenshots used in the README and guides (docs/images). Everything shown is
// disposable sandbox data: no real accounts, payments or production services.
// Run from app/: node tools/capture-docs-screenshots.mjs [name ...]
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import { writeFixture } from '../server/test-helpers.js';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DESKTOP = { width: 1440, height: 900, deviceScaleFactor: 1 };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const SETTLE_MS = 2500;
const TURN_TIMEOUT_MS = 40_000;
const FOCUS_MS = 800;
const PARALLEL_PAGES = 4;
const DAY_MS = 86_400_000;
const CLUB = {
  name: 'Riverside Poker Club', description: 'Friendly evening Hold’em and Omaha. New players welcome.', entryFeeCents: 0,
};
const CLUB_TABLES = [
  { name: 'Riverside Hold’em', game: 'holdem', seats: 6, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400 },
  { name: 'Riverside Omaha', game: 'plo', seats: 6, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400 },
];

const SHOTS = [
  { name: 'lobby', route: '/?play=1' },
  { name: 'table', table: true },
  { name: 'tournaments', route: '/tournaments' },
  { name: 'casino', route: '/casino' },
  { name: 'marketplace', route: '/marketplace', focus: '#marketplace-catalog' },
  { name: 'organizers', route: '/organizers' },
  { name: 'organizer-workspace', route: '/organiser?tab=club-overview' },
  { name: 'organizer-games', route: '/organiser?tab=my-tables', focus: '.ow-tabs' },
  { name: 'creator-workspace', route: '/contributor' },
  { name: 'phone-lobby', route: '/?play=1', viewport: PHONE },
  { name: 'phone-table', table: true, viewport: PHONE, player: 'guest' },
  { name: 'phone-tournaments', route: '/tournaments', viewport: PHONE },
];

// Pages load in parallel, so tabs in the background must run at full speed.
const CHROME_ARGS = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'];

const output = fileURLToPath(new URL('../../docs/images/', import.meta.url));
const wanted = new Set(process.argv.slice(2));
const executablePath = process.env.CHROME_PATH || (existsSync(MAC_CHROME) ? MAC_CHROME : '/usr/bin/google-chrome');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await mkdir(output, { recursive: true });
const sandbox = await startSandbox({ signal: stopOnSignals() });
let browser;

async function request(route, token, body) {
  const response = await fetch(sandbox.api + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${route}: ${JSON.stringify(data)}`);
  return data;
}

const register = (login, nick) => request('/api/auth/register', null, { login, nick, password: 'disposable-docs-capture' });

/** An organizer with an active membership, so the workspace shows its normal state. */
async function seedOrganizer() {
  const owner = await register('docs_organizer', 'Riverside');
  writeFixture(path.join(sandbox.directory, 'data'), (db) => {
    const expires = new Date(Date.now() + 30 * DAY_MS).toISOString();
    const insert = db.prepare(`INSERT INTO organizer_billing_memberships(user_id,role,active,expires_at) VALUES(?,?,1,?)
      ON CONFLICT(user_id,role) DO UPDATE SET active=1,expires_at=excluded.expires_at`);
    insert.run(owner.user.id, 'organizer', expires);
    insert.run(owner.user.id, 'contributor', expires);
  });
  return owner;
}

async function openPage(token, viewport) {
  // A context of its own keeps each player's sign-in separate.
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument((value) => {
    localStorage.setItem('ggpoker.token', value);
    localStorage.setItem('ggpoker.welcomeSeen', '1');
    sessionStorage.setItem('ggpoker.entered', '1');
  }, token);
  return page;
}

/** Gives the organizer a named club with free entry and two private Play Money tables. */
async function createClub(token) {
  await request('/api/organizers/me/profile', token, CLUB);
  for (const table of CLUB_TABLES) await request('/api/tables/host', token, { economy: 'play_money', ...table });
}

/** A seeded public table; bots fill the other seats once the player sits down. */
async function liveTableRoute(token) {
  const { tables } = await request('/api/tables', token);
  const table = tables.find((row) => row.game === 'holdem' && row.seats === 6) ?? tables[0];
  return `/table/${encodeURIComponent(table.id)}?buyin=${table.max_buyin}`;
}

async function capture(tokens, { name, route, focus, table = false, player = 'organizer', viewport = DESKTOP }) {
  const token = tokens[player];
  const page = await openPage(token, viewport);
  await page.goto(`${sandbox.url}/#${table ? await liveTableRoute(token) : route}`);
  await page.waitForSelector('.ls', { hidden: true });
  if (table) await page.waitForSelector('.act-fold:not([disabled])', { visible: true, timeout: TURN_TIMEOUT_MS });
  await pause(SETTLE_MS);
  if (focus) {
    await page.$eval(focus, (element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await pause(FOCUS_MS);
  }
  await page.screenshot({ path: path.join(output, `${name}.webp`), type: 'webp', quality: 84 });
  await page.browserContext().close();
  console.log(`captured ${name}`);
}

try {
  browser = await puppeteer.launch({ executablePath, headless: true, args: CHROME_ARGS });
  const organizer = await seedOrganizer();
  await createClub(organizer.token);
  const guest = await register('docs_player', 'Marina');
  const tokens = { organizer: organizer.token, guest: guest.token };
  const shots = SHOTS.filter(({ name }) => wanted.size === 0 || wanted.has(name));
  // The first page warms the development server, so the parallel ones do not time out on it.
  await capture(tokens, shots[0]);
  for (let next = 1; next < shots.length; next += PARALLEL_PAGES) {
    await Promise.all(shots.slice(next, next + PARALLEL_PAGES).map((shot) => capture(tokens, shot)));
  }
} finally {
  await browser?.close();
  await sandbox.close();
}
