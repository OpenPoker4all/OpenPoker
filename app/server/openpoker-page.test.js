// The public /openpoker page: its money example, its links and its files match what the platform does.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { marketplaceCommissionCents } from './marketplace-commerce.js';
import { ORGANIZER_TARIFFS } from './organizer-billing.js';
import { browserRng, countShuffles, furthest, shade, shuffle as pageShuffle, CARDS } from '../public/openpoker-shuffle.js';
import { shuffle } from './poker.js';
import { chips, SLICES } from '../public/openpoker-stage.js';
import { ECOSYSTEM_TARIFFS, tournamentPlayerFeeCents } from './ecosystem-plugins.js';
import { startServer } from './test-helpers.js';

const publicDir = path.resolve(import.meta.dirname, '../public');
const read = (name) => fs.readFileSync(path.join(publicDir, name), 'utf8');
const html = read('openpoker.html');
const script = read('openpoker-calculator.js');

test('the $1 split adds up and uses the Marketplace commission', () => {
  const perEntry = [...script.matchAll(/count \* (\d+)/g)].map((match) => Number(match[1]));
  const [organizer, creator, platform] = perEntry;
  assert.equal(organizer, 80 - marketplaceCommissionCents(80));
  assert.equal(creator, 20 - marketplaceCommissionCents(20));
  assert.equal(organizer + creator + platform, 100);
  for (const [name, cents] of [['organizer', organizer], ['creator', creator]]) assert.ok(html.includes(`${cents}¢ of each entry`), name);
  assert.ok(html.includes(`${platform}¢ of each entry`));
  assert.match(html, /64 percent for the club organizer, 16 percent for the plugin creator and 20 percent for OpenPlayers/);
});

test('the page keeps its limits beside the promise', () => {
  assert.match(html, /An example, not a forecast/);
  assert.match(html, /tested end to end with a simulated payment only/);
  assert.match(html, /does not give you shares, dividends or voting rights/);
  assert.match(html, /cannot be transferred or withdrawn/);
});

test('who earns what matches the commission and the membership price', () => {
  const idea = html.slice(html.indexOf('id="idea"'), html.indexOf('id="roles"'));
  const commission = marketplaceCommissionCents(100);
  assert.ok(idea.includes(`${100 - commission}% of every sale`));
  assert.ok(idea.includes(`${commission}% of every sale`));
  assert.ok(idea.includes(`$${ORGANIZER_TARIFFS.membership / 100}-a-month`));
  assert.match(idea, /It is not cash/);
  assert.match(idea, /Fixes are not paid/);
});

const seeded = (seed) => () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; };
const freshDeck = () => Array.from({ length: CARDS }, (_, i) => i);

test('the shuffle test follows the server shuffle step for step', () => {
  for (const seed of [1, 77, 90210]) assert.deepEqual(pageShuffle(freshDeck(), seeded(seed)), shuffle(freshDeck(), seeded(seed)));
});

test('the shuffle lines on the page are the server lines', () => {
  const shown = html.match(/<pre class="lines"[^>]*><code>([\s\S]*?)<\/code>/)[1].replaceAll('&gt;', '>');
  const server = fs.readFileSync(path.join(import.meta.dirname, 'poker.js'), 'utf8');
  for (const part of shown.split('\n\n')) assert.ok(server.includes(part), part);
});

test('the shuffle count adds up and measures how uneven it is', () => {
  const counts = new Uint32Array(CARDS * CARDS);
  countShuffles(counts, 200, seeded(5));
  for (let c = 0; c < CARDS; c++) assert.equal(counts.slice(c * CARDS, (c + 1) * CARDS).reduce((a, b) => a + b), 200);
  assert.equal(furthest(new Uint32Array(CARDS * CARDS).fill(10), 520), 0);
  assert.equal(furthest(new Uint32Array(CARDS * CARDS).fill(10).with(3, 15), 520), 50);
  assert.equal(shade(1), 'rgb(231 182 75)');
});

test('the browser random source stays from 0 up to, not including, 1', () => {
  const fill = (value) => ({ getRandomValues: (words) => words.fill(value) });
  assert.equal(browserRng(fill(0))(), 0);
  assert.ok(browserRng(fill(2 ** 32 - 1))() < 1);
});

test('every local file and section the page names exists', () => {
  const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((match) => match[1]);
  for (const ref of refs.filter((value) => value.startsWith('#'))) assert.ok(html.includes(`id="${ref.slice(1)}"`), ref);
  for (const ref of refs.filter((value) => /^\/[^#]*\.[a-z]+$/.test(value))) assert.ok(fs.existsSync(path.join(publicDir, ref)), ref);
});

test('no inline script, because the site policy blocks it', () => {
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(html, /\son[a-z]+="/);
});

test('a shared link shows its own card, small enough for WhatsApp', () => {
  const image = html.match(/property="og:image" content="https:\/\/openplayers\.live([^"]+)"/)?.[1];
  assert.ok(image);
  const { size } = fs.statSync(path.join(publicDir, image));
  assert.ok(size > 0 && size < 300 * 1024, `${image} is ${size} bytes`);
});

test('the page uses the current role names and claims no club ratings, which do not exist', () => {
  assert.doesNotMatch(html, /contributors?\b/i);
  assert.doesNotMatch(html, /\bratings?\b/i);
});

const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
const panel = (id) => html.slice(html.indexOf(`<section class="panel" id="${id}"`), html.indexOf('</section>', html.indexOf(`<section class="panel" id="${id}"`)));

test('the Organizer example uses the real tariff and adds up', () => {
  const HOURS = 16, ENTRIES = 100, PLAYERS = 40;
  const { membership, cash_setup: setup, cash_hour: hour, tournament_setup: tournament, cash_hour_tiers: tiers } = ORGANIZER_TARIFFS;
  const text = panel('organizers');
  const gross = membership + setup + HOURS * hour;
  for (const cents of [membership, setup, HOURS * hour, ENTRIES * 64, gross - ENTRIES * 64]) assert.ok(text.includes(dollars(cents)), dollars(cents));
  assert.ok(ENTRIES * 64 <= setup + HOURS * hour, 'hosting credit cannot pay for the membership');
  assert.ok(HOURS <= tiers[0].through, 'every example hour is in the first price tier');
  assert.ok(text.includes(`the same month is $${gross / 100}.`));
  assert.ok(text.includes(`$${(tournament + tournamentPlayerFeeCents(PLAYERS)) / 100} in all`));
});

test('the Creator example uses the real commission and membership', () => {
  const CLUBS = 10, PRICE = 2500;
  const text = panel('creators');
  const commission = CLUBS * marketplaceCommissionCents(PRICE);
  const membership = ECOSYSTEM_TARIFFS.contributor_membership_cents;
  for (const cents of [CLUBS * PRICE, commission, membership, CLUBS * PRICE - commission - membership]) assert.ok(text.includes(dollars(cents)), dollars(cents));
});

test('the Helper example counts the languages the app has', () => {
  const languages = fs.readdirSync(path.resolve(publicDir, '../src/lib/i18n-play')).filter((name) => name.endsWith('.json'));
  assert.ok(panel('helpers').includes(`${languages.length} languages besides English`));
});

test('every tab opens a panel, and the diagram shows the same split as the calculator', () => {
  const targets = [...html.matchAll(/role="tab" id="tab-([a-z]+)" aria-controls="([a-z]+)"/g)];
  assert.equal(targets.length, 4);
  for (const [, tab, target] of targets) { assert.equal(tab, target); assert.ok(panel(target).includes(`aria-labelledby="tab-${tab}"`)); }
  for (const drawing of [read('openpoker-model.svg'), html]) for (const cents of ['64¢', '16¢', '20¢']) assert.ok(drawing.includes(`>${cents}</text>`), cents);
});

test('the 3D cake is cut in the same proportions as the money', () => {
  for (const size of [.068, .088]) {
    const data = chips(size), FIELDS = 10, KIND = 8, counts = [0, 0, 0];
    for (let index = KIND; index < data.length; index += FIELDS) counts[data[index]] += 1;
    const total = data.length / FIELDS;
    assert.deepEqual(SLICES.map(({ from, to }) => Math.round((to - from) / 3.6)), [64, 16, 20]);
    // The cuts are exact; whole chips cannot fill every arc, so the count may differ a little.
    [64, 16, 20].forEach((share, kind) => assert.ok(Math.abs(counts[kind] / total * 100 - share) < 4, `${SLICES[kind].id}: ${counts[kind]} of ${total}`));
  }
});

test('the drawn cake stays on the page for visitors without 3D', () => {
  assert.match(html, /<svg class="cake"/);
  assert.match(read('openpoker.css'), /\.stage, \.cut \{ display: none; \}/);
});

test('the trailer opens the page, waits for the visitor and warns about flashing first', () => {
  const film = html.match(/<section class="film"[\s\S]*?<\/section>/)?.[0];
  assert.ok(film && html.indexOf(film) < html.indexOf('<h1'));
  assert.match(film, /<video controls playsinline preload="none"/);
  assert.doesNotMatch(film, /autoplay/);
  assert.match(film, /flashing lights/);
  const poster = film.match(/poster="([^"]+)"/)[1];
  assert.ok(fs.existsSync(path.join(publicDir, poster)), poster);
});

test('the server sends the trailer as video, in parts, which Safari requires', async () => {
  const srv = await startServer();
  try {
    const res = await fetch(`${srv.base}/assets/openpoker/trailer.mp4`, { headers: { range: 'bytes=0-1023' } });
    const part = Buffer.from(await res.arrayBuffer());
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('content-type'), 'video/mp4');
    assert.equal(part.length, 1024);
    assert.equal(part.toString('latin1', 4, 8), 'ftyp');
  } finally { await srv.stop(); }
});
