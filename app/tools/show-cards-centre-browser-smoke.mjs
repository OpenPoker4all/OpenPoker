#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// A card the player shows after the hand lands in the middle of the felt, not on another seat's
// portrait. Local engine-generated fixtures in the contributor sandbox; no production accounts.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox } from './contributor-sandbox.mjs';
import { PokerTable } from '../server/table.js';

const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/show-cards-centre');
const REPORT_ONLY = process.env.REPORT_ONLY === '1';
await mkdir(artifacts, { recursive: true });
const sandbox = await startSandbox();
let browser;
const card = (s) => ({ r: s[0], s: s[1], v: '23456789TJQKA'.indexOf(s[0]) + 2 });

// A finished heads-up-style showdown at an N-seat table: the hero and one opponent went to the river.
function endedHand(user, tableId, seats, handNo) {
  const t = new PokerTable({ id: tableId, name: 'Show cards', game: 'holdem', seats, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400, rakePercent: 0 });
  t.saveHand = () => {};
  for (let i = 0; i < seats; i++) t.sit({ id: i === 0 ? user.id : `fixture-${i}`, nick: i === 0 ? 'Hero' : `Player ${i + 1}` }, i, 100);
  t.button = 2; t.handNo = handNo; t.street = 'turn';
  t.board = ['2c', '3d', '4h', '9s'].map(card);
  t.deck = ['5s', 'Ac', 'Kc'].slice(2).map(card);
  const holes = [['Ah', 'Ad'], ['Kh', 'Kd']];
  t.seats.forEach((s, i) => Object.assign(s.player, { inHand: true, folded: i > 1, allIn: i < 2, totalBet: i < 2 ? 100 : 0, bet: 0, stack: i < 2 ? 0 : 100, acted: true, cards: (holes[i] || ['6c', '7d']).map(card), winAmount: 0 }));
  t.pot = 200;
  t.runout();
  return t.snapshotFor(user.id);
}

const MEASURE = () => {
  const rect = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
  const centre = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const stage = rect(document.querySelector('.table-stage'));
  const target = { x: stage.left + stage.width * 0.5, y: stage.top + stage.height * 0.45 };
  const overlaps = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
  const landed = [...document.querySelectorAll('.card-slot.fade-up')].map((slot) => {
    const r = rect(slot);
    const c = centre(r);
    const own = slot.closest('.seat');
    const hits = [...document.querySelectorAll('.seat')].filter((s) => s !== own)
      .filter((s) => overlaps(r, rect(s.querySelector('.avatar-wrap'))))
      .map((s) => s.querySelector('.plate .nm')?.textContent || s.className);
    return { seat: own.dataset.seat ?? own.className, rect: r, centre: c, dx: c.x - target.x, dy: c.y - target.y, coversAvatarOf: hits };
  });
  return { stage, target, landed, viewport: { width: innerWidth, height: innerHeight } };
};

try {
  const response = await fetch(sandbox.api + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: `showc${Date.now()}`, nick: 'Show Test', password: 'disposable-show-test' }) });
  assert.ok(response.ok);
  const account = await response.json();
  const hosted = await fetch(sandbox.api + '/api/tables/host', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${account.token}` }, body: JSON.stringify({ economy: 'play_money', name: 'Show fixture', game: 'holdem', seats: 6, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400 }) });
  assert.ok(hosted.ok);
  const table = await hosted.json();
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath = process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim());
  browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: 1200, height: 800, isMobile: false, hasTouch: false });
  await page.evaluateOnNewDocument((token) => {
    if (sessionStorage.getItem('fixture.desktop') !== 'false') window.ggDesktop = {};
    sessionStorage.setItem('ggpoker.entered', '1'); localStorage.setItem('ggpoker.token', token);
    localStorage.setItem('ggpoker.welcomeSeen', '1'); localStorage.setItem('ggpoker.sound', '0');
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url, protocols) { super(url, protocols); this.isFixtureTable = new URL(url, location.href).pathname === '/ws'; if (this.isFixtureTable) window.fixtureSocket = this; }
      set onmessage(handler) {
        if (!this.isFixtureTable) { super.onmessage = handler; return; }
        window.injectTable = (message) => handler.call(this, new MessageEvent('message', { data: JSON.stringify(message) }));
        super.onmessage = (event) => { if (!window.fixtureActive) handler.call(this, event); };
      }
    };
  }, account.token);
  await page.goto(sandbox.url + '/#/table/' + encodeURIComponent(table.id) + '?observe=1');
  await page.waitForFunction(() => typeof window.injectTable === 'function');
  await page.waitForSelector('.ls-content:not([inert])');
  await page.waitForSelector('.ls', { hidden: true });

  const results = [];
  const scenarios = [];
  for (const seats of [2, 6, 9]) {
    for (const [width, height, desktop] of [[1200, 800, true], [900, 650, true], [390, 800, false], [360, 640, false]]) {
      for (const shower of ['hero', 'opponent']) scenarios.push({ seats, width, height, desktop, shower });
    }
  }
  let handNo = 500;
  for (const sc of scenarios) {
    await page.evaluate((desktop) => { sessionStorage.setItem('fixture.desktop', String(desktop)); window.ggDesktop = desktop ? {} : undefined; }, sc.desktop);
    await page.setViewport({ width: sc.width, height: sc.height, isMobile: !sc.desktop, hasTouch: !sc.desktop });
    await page.waitForFunction(() => typeof window.injectTable === 'function' && window.fixtureSocket?.readyState === 1);
    await page.waitForSelector('.ls-content:not([inert])');
    await page.waitForSelector('.ls', { hidden: true });
    handNo += 1;
    const base = endedHand(account.user, table.id, sc.seats, handNo);
    const showerSeat = sc.shower === 'hero' ? 0 : 1;
    const withHands = (shown) => ({
      ...base, seats: sc.seats, street: 'ended', actor: null,
      players: base.players.map((p, i) => {
        const holes = i === 0 ? ['Ah', 'Ad'] : i === 1 ? ['Kh', 'Kd'] : ['??', '??'];
        return { ...p, cards: p.isMe || i === showerSeat ? holes : ['??', '??'], reveal: false, folded: false, winAmount: 0, shown: i === showerSeat ? shown : [] };
      }),
    });
    await page.evaluate((state) => { window.fixtureActive = true; window.injectTable({ type: 'joined', tableId: state.id, seat: 0, observe: false }); window.injectTable({ type: 'state', state }); }, withHands([]));
    await page.waitForSelector('.table-stage');
    await new Promise((r) => setTimeout(r, 300));
    await page.evaluate((ev, state) => {
      window.injectTable({ type: 'event', event: ev });
      window.injectTable({ type: 'state', state });
    }, { type: 'cards_shown', seat: showerSeat, playerId: showerSeat === 0 ? account.user.id : `fixture-${showerSeat}`, nick: showerSeat === 0 ? 'Hero' : 'Player 2', indices: [0], cards: ['Ah'] }, withHands([0]));
    await page.waitForSelector('.card-slot.fade-up');
    await page.waitForFunction(() => [...document.querySelectorAll('.card-slot.fade-up')].every((n) => n.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle')), { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 150));
    const m = await page.evaluate(MEASURE);
    const name = `show-${sc.shower}-${sc.seats}seats-${sc.width}x${sc.height}`;
    await page.screenshot({ path: path.join(artifacts, `${name}.png`) });
    results.push({ name, ...sc, ...m });
  }
  // Resizing the table after a card was shown re-measures it: it stays in the middle, nobody's portrait.
  for (const [from, to] of [[[1200, 800, true], [900, 650, true]], [[390, 800, false], [360, 640, false]], [[390, 800, false], [800, 390, false]], [[800, 390, false], [390, 800, false]]]) {
    await page.evaluate((desktop) => { sessionStorage.setItem('fixture.desktop', String(desktop)); window.ggDesktop = desktop ? {} : undefined; }, from[2]);
    await page.setViewport({ width: from[0], height: from[1], isMobile: !from[2], hasTouch: !from[2] });
    await page.waitForSelector('.ls', { hidden: true });
    handNo += 1;
    const base = endedHand(account.user, table.id, 6, handNo);
    const withHands = (shown) => ({
      ...base, seats: 6, street: 'ended', actor: null,
      players: base.players.map((p, i) => ({ ...p, cards: i === 0 ? ['Ah', 'Ad'] : ['??', '??'], reveal: false, folded: false, winAmount: 0, shown: i === 0 ? shown : [] })),
    });
    await page.evaluate((state) => { window.fixtureActive = true; window.injectTable({ type: 'joined', tableId: state.id, seat: 0, observe: false }); window.injectTable({ type: 'state', state }); }, withHands([]));
    await new Promise((r) => setTimeout(r, 300));
    await page.evaluate((ev, state) => { window.injectTable({ type: 'event', event: ev }); window.injectTable({ type: 'state', state }); },
      { type: 'cards_shown', seat: 0, playerId: account.user.id, nick: 'Hero', indices: [0, 1], cards: ['Ah', 'Ad'] }, withHands([0, 1]));
    await page.waitForFunction(() => document.querySelectorAll('.card-slot.fade-up').length === 2 && [...document.querySelectorAll('.card-slot.fade-up')].every((n) => n.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle')), { timeout: 5000 });
    await page.setViewport({ width: to[0], height: to[1], isMobile: !to[2], hasTouch: !to[2] });
    await page.evaluate((desktop) => { sessionStorage.setItem('fixture.desktop', String(desktop)); window.ggDesktop = desktop ? {} : undefined; window.dispatchEvent(new Event('resize')); }, to[2]);
    await page.waitForSelector('.ls', { hidden: true });
    await new Promise((r) => setTimeout(r, 600));
    const m = await page.evaluate(MEASURE);
    const name = `resize-${from[0]}x${from[1]}-to-${to[0]}x${to[1]}`;
    await page.screenshot({ path: path.join(artifacts, `${name}.png`) });
    results.push({ name, seats: 6, shower: 'hero', resized: true, ...m });
  }
  await writeFile(path.join(artifacts, 'latest-geometry.json'), JSON.stringify(results, null, 2));

  // Landed card centre must be within this fraction of the stage of the felt centre, and on nobody's portrait.
  const failures = [];
  for (const r of results) {
    for (const l of r.landed) {
      // The pull toward the seat (12%) plus the side-by-side fan of a hand stay inside this central region.
      const tolX = r.stage.width * 0.15, tolY = r.stage.height * 0.12;
      if (Math.abs(l.dx) > tolX || Math.abs(l.dy) > tolY) failures.push(`${r.name}: card centre is ${Math.round(l.dx)}px/${Math.round(l.dy)}px from the table centre (stage ${Math.round(r.stage.width)}x${Math.round(r.stage.height)})`);
      if (l.coversAvatarOf.length) failures.push(`${r.name}: card covers the avatar of ${l.coversAvatarOf.join(', ')}`);
    }
    if (!r.landed.length) failures.push(`${r.name}: no shown card was animated`);
  }
  console.log(JSON.stringify({ scenarios: results.length, failures: failures.length }, null, 2));
  for (const f of failures) console.log('FAIL ' + f);
  assert.deepEqual(errors, [], 'no page errors');
  if (!REPORT_ONLY) assert.equal(failures.length, 0, `${failures.length} show-card landing checks failed`);
} finally {
  await browser?.close();
  await sandbox.close();
}
