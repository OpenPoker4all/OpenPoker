#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Takes the raw screenshots behind docs/images. Everything shown is disposable sandbox data:
// no real accounts, payments or production services. Run from app/, then frame the result:
//   node tools/capture-docs-screenshots.mjs <raw-folder> [name ...]
//   node tools/frame-docs-screenshots.mjs <raw-folder>
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import { writeFixture } from '../server/test-helpers.js';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DESKTOP = { width: 1440, height: 900, deviceScaleFactor: 2 };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const SETTLE_MS = 2500;
const SPIN_MS = 5000;
const HAND_TIMEOUT_MS = 300_000;
const ACTION_MS = 700;
const DEAL_MS = 2000;
const FLOP_CARDS = 3;
const TABLE_GUESTS = ['Andrei', 'Sofia'];
const FOCUS_MS = 800;
const PARALLEL_PAGES = 4;
const EVENT_FILL_MS = 45_000;
const EVENTS_TO_ENTER = 12;
const SERVICE_CREDIT_CENTS = 6000;
const DAY_MS = 86_400_000;
const MADE_HAND = /pair|three of a kind|straight|flush|full house|four of a kind/i;
// As on the hosted service: daily events that bots enter ahead of the start, and club tables with Cash Chips.
const SERVER = {
  DANGG_PLAY_ROTATION: '1', GGPOKER_REGISTER_LIMIT_PER_HOUR: '60', GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce',
};

const CASINO_BET = { game: 'olympus-gold', bet: 100 };

const CLUBS = [
  { nick: 'Riverside', name: 'Riverside Poker Club', description: 'Friendly evening Hold’em and Omaha. New players welcome.', members: 9, stars: 5, unit: 'RVR' },
  { nick: 'Vera', name: 'Harbour Omaha Club', description: 'Pot-Limit Omaha every night, from four cards to six.', members: 7, stars: 5, unit: 'HBR' },
  { nick: 'Tomas', name: 'Sunday Final Table', description: 'One big tournament a week, with satellites from Monday.', members: 5, stars: 4, unit: 'SFT' },
];
const PLAYERS = ['Marina', 'Andrei', 'Sofia', 'Lukas', 'Elena', 'Jonas', 'Mira', 'Paul', 'Nadia'];
const PORTRAITS = {
  Riverside: 'dg-03', Vera: 'dg-08', Tomas: 'dg-09', Marina: 'dg-05', Andrei: 'dg-01', Sofia: 'dg-02',
  Lukas: 'dg-04', Elena: 'dg-11', Jonas: 'dg-12', Mira: 'dg-10', Paul: 'dg-07', Nadia: 'dg-06',
};
const CLUB_TABLES = [
  { name: 'Riverside Hold’em', game: 'holdem', seats: 6, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400, rakePercent: 2, rakeCap: 5 },
  { name: 'Riverside Omaha', game: 'plo', seats: 6, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400, rakePercent: 2, rakeCap: 5 },
];

const SHOTS = [
  { name: 'lobby', route: '/?play=1', click: '.cash-dots button', wait: FOCUS_MS },
  { name: 'tournaments', route: '/tournaments' },
  { name: 'casino', route: '/casino' },
  { name: 'slots', route: '/slots/olympus-gold', click: '::-p-text(SPIN)', wait: SPIN_MS },
  { name: 'roulette', route: '/casino?game=roulette' },
  { name: 'marketplace', route: '/marketplace', focus: '#marketplace-catalog' },
  { name: 'organizers', route: '/organizers', focus: '.org-toolbar' },
  { name: 'club-page', club: true },
  { name: 'organizer-workspace', route: '/organiser?tab=club-overview', player: 'Riverside', focus: '.ow-tabs' },
  { name: 'organizer-games', route: '/organiser?tab=my-tables', player: 'Riverside', focus: '.ow-tabs' },
  { name: 'creator-workspace', route: '/contributor', player: 'Riverside' },
  { name: 'phone-lobby', route: '/?play=1', viewport: PHONE },
  { name: 'phone-tournaments', route: '/tournaments', viewport: PHONE },
  // Each table seats two more people beside the bots, so no seat is empty.
  { name: 'table', table: 0 },
  { name: 'omaha-table', table: 0, game: 'omaha' },
  { name: 'phone-table', table: 1, viewport: PHONE },
];

// Pages load in parallel, so tabs in the background must run at full speed.
const CHROME_ARGS = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'];

const [folder, ...names] = process.argv.slice(2);
if (!folder) throw new Error('Name a folder for the raw screenshots.');
const output = path.resolve(folder);
const wanted = new Set(names);
const executablePath = process.env.CHROME_PATH || (existsSync(MAC_CHROME) ? MAC_CHROME : '/usr/bin/google-chrome');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await mkdir(output, { recursive: true });
const sandbox = await startSandbox({ signal: stopOnSignals(), env: SERVER });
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

/** Three clubs with active memberships, members and ratings, so every page shows its normal state. */
async function seedPeople() {
  const tokens = {}, ids = {};
  for (const nick of [...CLUBS.map((club) => club.nick), ...PLAYERS]) {
    const { user, token } = await register(`docs_${nick.toLowerCase()}`, nick);
    tokens[nick] = token;
    ids[nick] = user.id;
  }
  writeFixture(path.join(sandbox.directory, 'data'), (db) => {
    const now = new Date().toISOString(), expires = new Date(Date.now() + 30 * DAY_MS).toISOString();
    const member = db.prepare(`INSERT INTO organizer_billing_memberships(user_id,role,active,expires_at) VALUES(?,?,1,?)
      ON CONFLICT(user_id,role) DO UPDATE SET active=1,expires_at=excluded.expires_at`);
    const join = db.prepare("INSERT INTO organizer_club_members(organizer_id,user_id,status,created_at,updated_at) VALUES(?,?,'approved',?,?)");
    const vote = db.prepare('INSERT INTO organizer_club_votes(organizer_id,user_id,stars) VALUES(?,?,?)');
    const portrait = db.prepare('UPDATE users SET avatar=? WHERE id=?');
    for (const [nick, art] of Object.entries(PORTRAITS)) portrait.run(`/assets/avatars/${art}.webp`, ids[nick]);
    const credits = db.prepare(`INSERT INTO organizer_billing_accounts(user_id,balance_cents) VALUES(?,?)
      ON CONFLICT(user_id) DO UPDATE SET balance_cents=excluded.balance_cents`);
    for (const club of CLUBS) {
      credits.run(ids[club.nick], SERVICE_CREDIT_CENTS);
      for (const role of ['organizer', 'contributor']) member.run(ids[club.nick], role, expires);
      for (const nick of PLAYERS.slice(0, club.members)) {
        join.run(ids[club.nick], ids[nick], now, now);
        vote.run(ids[club.nick], ids[nick], club.stars);
      }
    }
  });
  for (const { nick, name, description, unit } of CLUBS) {
    await request('/api/organizers/me/profile', tokens[nick], { name, description, entryFeeCents: 0 });
    await request('/api/organizers/me/chip-unit', tokens[nick], { chipUnit: unit, chipUnitNote: '' });
  }
  for (const table of CLUB_TABLES) await request('/api/tables/host', tokens.Riverside, { economy: 'organizer', idempotencyKey: `docs-${table.game}`, ...table });
  return tokens;
}

/** A few real rounds, so the casino shows results instead of an empty list. */
async function playCasino(tokens) {
  for (const nick of PLAYERS) {
    for (let round = 0; round < 4; round += 1) await request('/api/games/slot', tokens[nick], CASINO_BET);
  }
}

/** Players enter the next Play Money events they can afford, so the list shows real entries.
 * Those who play at the tables stay out and keep their chips for the buy-in. */
async function enterEvents(tokens) {
  const { tournaments } = await request('/api/tournaments', tokens.Marina);
  const entrants = PLAYERS.filter((nick) => nick !== 'Marina' && !TABLE_GUESTS.includes(nick));
  const open = tournaments.filter((event) => event.status === 'registering' && !event.private && !event.chip_economy)
    .sort((a, b) => a.start_at.localeCompare(b.start_at)).slice(0, EVENTS_TO_ENTER);
  for (const [index, event] of open.entries()) {
    for (const nick of entrants.slice(0, entrants.length - (index % 3))) {
      // An event may refuse a player, for example when the buy-in is above their balance.
      await request(`/api/tournaments/${event.id}/register`, tokens[nick], {}).catch((error) => console.log(`${nick} did not enter: ${error.message}`));
    }
  }
}

async function openPage(token, viewport) {
  // A context of its own keeps each player's sign-in separate.
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument((value) => {
    localStorage.setItem('ggpoker.token', value);
    localStorage.setItem('ggpoker.welcomeSeen', '1');
    // The card squeeze would cover the player's own cards in a still picture.
    localStorage.setItem('openpoker.revealAnimation', '0');
    sessionStorage.setItem('ggpoker.entered', '1');
  }, token);
  return page;
}

/** A cheap seeded six-seat table of a game; bots fill the other seats once a player sits down. */
async function liveTableRoute(token, game, index) {
  const { tables } = await request('/api/tables', token);
  const rows = tables.filter((row) => row.game === game && row.seats === 6 && !row.private).sort((a, b) => a.bb - b.bb);
  if (!rows[index]) throw new Error(`The sandbox has no six-seat ${game} table ${index}.`);
  return `/table/${encodeURIComponent(rows[index].id)}?buyin=${rows[index].max_buyin}`;
}

/** Checks or calls until `ready` holds on this player's turn, or until `stop.done`. */
async function play(page, ready, stop) {
  const deadline = Date.now() + HAND_TIMEOUT_MS;
  while (Date.now() < deadline && !stop.done) {
    const turn = await page.$('.act-fold:not([disabled])');
    if (turn && await ready(page)) return true;
    if (turn) await page.$$eval('.act-check:not([disabled]), .act-call:not([disabled])', ([button]) => button?.click());
    await pause(ACTION_MS);
  }
  if (!stop.done) throw new Error('No suitable hand was dealt in time.');
  return false;
}

/** A flop with every seat taken and a made hand: the clearest picture of a table. */
async function fullTableWithHand(page) {
  return page.evaluate((cards, pattern) => {
    const centre = document.querySelector('.table-center');
    const made = new RegExp(pattern, 'i').test(document.querySelector('.table-page, .app-window')?.textContent.match(/(high card|one pair|two pair|three of a kind|straight|flush|full house|four of a kind)/i)?.[0] || '');
    return !!centre && document.querySelectorAll('.table-center .board > *').length === cards && !/pre-?flop/i.test(centre.textContent)
      && !/open seat/i.test(document.body.innerText) && made;
  }, FLOP_CARDS, MADE_HAND.source);
}

async function capture(tokens, { name, route, focus, click, wait, table, club = false, game = 'holdem', player = 'Marina', viewport = DESKTOP }) {
  const page = await openPage(tokens[player], viewport);
  const live = table !== undefined;
  let target = route;
  if (live) target = await liveTableRoute(tokens[player], game, table);
  if (club) target = `/c/${(await request('/api/organizers', tokens[player])).clubs.find((row) => row.nick === 'Riverside').slug}`;
  const stop = { done: false }, others = [];
  if (live) {
    for (const nick of TABLE_GUESTS) others.push(await openPage(tokens[nick], DESKTOP));
    for (const other of others) await other.goto(`${sandbox.url}/#${target}`);
  }
  await page.goto(`${sandbox.url}/#${target}`);
  await page.waitForSelector('.ls', { hidden: true });
  const helping = others.map((other) => play(other, () => false, stop));
  try {
    if (live) {
      await play(page, fullTableWithHand, stop);
      await pause(DEAL_MS);
    }
    if (!live) await pause(SETTLE_MS);
    if (click) {
      await page.click(click);
      await pause(wait);
    }
    if (focus) {
      // Room below the last section lets a short page still scroll its focus to the top.
      await page.addStyleTag({ content: '.org-page { padding-bottom: 60vh }' });
      await page.$eval(focus, (element) => element.scrollIntoView({ block: 'start', behavior: 'instant' }));
      await pause(FOCUS_MS);
    }
    await page.screenshot({ path: path.join(output, `${name}.webp`), type: 'webp', quality: 95 });
  } finally {
    stop.done = true;
    await Promise.allSettled(helping);
    for (const opened of [page, ...others]) await opened.browserContext().close();
  }
  console.log(`captured ${name}`);
}

try {
  browser = await puppeteer.launch({ executablePath, headless: true, args: CHROME_ARGS, protocolTimeout: HAND_TIMEOUT_MS });
  const tokens = await seedPeople();
  await playCasino(tokens);
  await enterEvents(tokens);
  const shots = SHOTS.filter(({ name }) => wanted.size === 0 || wanted.has(name));
  if (shots.some(({ name }) => name.endsWith('tournaments'))) await pause(EVENT_FILL_MS);
  // The first page warms the development server, so the parallel ones do not time out on it.
  await capture(tokens, shots[0]);
  const pages = shots.slice(1).filter((shot) => shot.table === undefined), tables = shots.slice(1).filter((shot) => shot.table !== undefined);
  for (let next = 0; next < pages.length; next += PARALLEL_PAGES) {
    await Promise.all(pages.slice(next, next + PARALLEL_PAGES).map((shot) => capture(tokens, shot)));
  }
  for (const shot of tables) await capture(tokens, shot);
} finally {
  await browser?.close();
  await sandbox.close();
}
// Everything is saved and removed by now; a leftover development-server handle must not hold the process.
process.exit();
