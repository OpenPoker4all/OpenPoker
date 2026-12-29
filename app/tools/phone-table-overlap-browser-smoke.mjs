#!/usr/bin/env node
// Phone table overlaps found on a real phone: the hero's win plaque, the dealer disc and the open
// chat must stay off the hole cards and the board. Local engine fixtures only; no game actions.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import { PokerTable } from '../server/table.js';

const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/phone-table-overlap');
await mkdir(artifacts, { recursive: true });
const VIEWPORTS = [[320, 568], [390, 844], [430, 932]];
const card = (s) => ({ r: s[0], s: s[1], v: '23456789TJQKA'.indexOf(s[0]) + 2 });

/** A finished river hand at a 6-max table: the hero (seat 0) won, the button sits at `button`. */
function riverWin(user, tableId, button, handNo) {
  const t = new PokerTable({ id: tableId, name: 'Overlap fixture', game: 'holdem', seats: 6, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400, rakePercent: 0 });
  t.saveHand = () => {};
  for (let i = 0; i < 6; i++) t.sit({ id: i === 0 ? user.id : `fixture-${i}`, nick: i === 0 ? 'Hero' : `Player ${i + 1}` }, i, 400);
  t.button = button; t.handNo = handNo; t.street = 'river';
  t.board = ['As', 'Kd', '7c', '4h', '2s'].map(card);
  t.seats.forEach((s, i) => Object.assign(s.player, { inHand: true, folded: i > 1, allIn: false, totalBet: i < 2 ? 50 : 0, bet: 0, stack: 350, acted: true, cards: (i === 0 ? ['Ah', 'Ad'] : ['6c', '7d']).map(card), winAmount: 0 }));
  const state = t.snapshotFor(user.id);
  return { ...state, actor: null, players: state.players.map((p) => ({ ...p, winAmount: p.isMe ? 5700 : 0 })) };
}

/** An all-in on the turn that runs once: `holes` per seat (seat 0 is you), `turn` board, `river` card. */
function allInRunout(user, tableId, holes, turn, river, handNo) {
  const t = new PokerTable({ id: tableId, name: 'Muck fixture', game: 'holdem', seats: 6, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400, rakePercent: 0 });
  t.saveHand = () => {};
  holes.forEach((_, i) => t.sit({ id: i === 0 ? user.id : `fixture-${i}`, nick: i === 0 ? 'Hero' : `Player ${i + 1}` }, i, 100));
  t.button = 1; t.handNo = handNo; t.street = 'turn';
  t.board = turn.map(card);
  t.deck = [card(river)];
  t.seats.forEach((s, i) => { if (s.player) Object.assign(s.player, { inHand: true, folded: false, allIn: true, totalBet: 100, bet: 0, stack: 0, acted: true, cards: holes[i].map(card), winAmount: 0 }); });
  t.pot = 100 * holes.length;
  t.runout();
  for (const id of [...(t.runRound?.asked || [])]) t.decideRuns(id, 1);
  return t.snapshotFor(user.id);
}

const overlap = (a, b) => a && b && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
const rects = (page, sel) => page.$$eval(sel, (ns) => ns.filter((n) => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden')
  .map((n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }));

const sandbox = await startSandbox({ signal: stopOnSignals() });
let browser;
try {
  const reg = await fetch(sandbox.api + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: `overlap${Date.now()}`, nick: 'Overlap Test', password: 'disposable-overlap-test' }) });
  assert.ok(reg.ok);
  const account = await reg.json();
  const hosted = await fetch(sandbox.api + '/api/tables/host', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${account.token}` }, body: JSON.stringify({ economy: 'play_money', name: 'Overlap fixture', game: 'holdem', seats: 6, sb: 1, bb: 2, min_buyin: 40, max_buyin: 400 }) });
  assert.ok(hosted.ok);
  const table = await hosted.json();
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath = process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim());
  browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.evaluateOnNewDocument((token) => {
    localStorage.setItem('openpoker.revealAnimation', '0'); sessionStorage.setItem('ggpoker.entered', '1'); localStorage.setItem('ggpoker.token', token); localStorage.setItem('ggpoker.welcomeSeen', '1'); localStorage.setItem('ggpoker.sound', '0');
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url, protocols) { super(url, protocols); this.isFixtureTable = new URL(url, location.href).pathname === '/ws'; }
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

  let handNo = 10;
  for (const [width, height] of VIEWPORTS) {
    await page.setViewport({ width, height, isMobile: true, hasTouch: true });
    for (let button = 0; button < 6; button++) {
      const state = riverWin(account.user, table.id, button, ++handNo);
      await page.evaluate((s) => { window.fixtureActive = true; window.injectTable({ type: 'joined', tableId: s.id, seat: 0, observe: false }); window.injectTable({ type: 'state', state: { ...s, now: Date.now() } }); }, state);
      await page.waitForSelector('.board .card-slot, .board .pcard');
      await page.waitForSelector('.seat.me .win-amount');
      await new Promise((r) => setTimeout(r, 1200));
      const board = await rects(page, '.board .pcard');
      const [dealer] = await rects(page, '.dealer-btn');
      assert.equal(board.length, 5, 'five board cards');
      assert.ok(!board.some((b) => overlap(dealer, b)), `${width}x${height}: dealer disc at seat ${button} stays off the board`);
      const [win] = await rects(page, '.seat.me .win-amount');
      const hole = await rects(page, '.seat.me .cards .pcard');
      assert.ok(hole.length === 2 && !hole.some((h) => overlap(win, h)), `${width}x${height}: the win plaque stays off your hole cards`);
      assert.ok(win.top >= 0 && win.left >= 0 && win.right <= width, `${width}x${height}: the win plaque stays on screen`);
    }
    await page.screenshot({ path: path.join(artifacts, `win-dealer-${width}.png`) });
    await page.evaluate(() => document.querySelector('.tchat-toggle[data-tip="Chat"]')?.click());
    if (!await page.$('.tchat-panel')) {
      await page.evaluate(() => document.querySelector('.tchat-swipe-handle')?.click());
      await page.waitForSelector('.tchat-toggle[data-tip="Chat"]', { visible: true });
      await page.evaluate(() => document.querySelector('.tchat-toggle[data-tip="Chat"]').click());
    }
    await page.waitForSelector('.tchat-panel', { visible: true });
    await new Promise((r) => setTimeout(r, 300));
    const [panel] = await rects(page, '.tchat-panel');
    const board = await rects(page, '.board .pcard');
    // With a full log the panel grows upwards to the log's max height: it must still end below the board.
    const grow = await page.$eval('.tchat-log', (n) => parseFloat(getComputedStyle(n).maxHeight) - n.getBoundingClientRect().height);
    const full = { ...panel, top: panel.top - grow };
    assert.ok(!board.some((b) => overlap(full, b)), `${width}x${height}: the open chat, full of messages, stays off the board`);
    await page.screenshot({ path: path.join(artifacts, `chat-${width}.png`) });
    await page.evaluate(() => document.querySelector('.tchat-toggle[data-tip="Chat"]').click());
    await page.waitForFunction(() => !document.querySelector('.tchat-panel'));
  }
  // All-in showdown: every hand is up through the runout; once the pot is paid only the winners' stay up.
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  const cases = [
    { name: 'hero wins, two losers', holes: [['Ah', 'Ad'], ['Kh', 'Kd'], ['Qh', 'Qd']], turn: ['2c', '3d', '4h', '9s'], river: '5s' },
    { name: 'split pot', holes: [['2c', '3c'], ['2d', '3d']], turn: ['As', 'Ks', 'Qs', 'Js'], river: 'Ts' },
    { name: 'hero loses', holes: [['Kh', 'Kd'], ['Ah', 'Ad']], turn: ['2c', '7d', '8h', '9s'], river: '4c' },
  ];
  for (const c of cases) {
    const state = allInRunout(account.user, table.id, c.holes, c.turn, c.river, ++handNo);
    assert.equal(state.street, 'ended', c.name);
    const losers = state.players.filter((p) => !p.isMe && p.reveal && !(p.winAmount > 0)).map((p) => p.seat).sort();
    const winners = state.players.filter((p) => !p.isMe && p.reveal && p.winAmount > 0).map((p) => p.seat).sort();
    await page.evaluate((s) => { window.injectTable({ type: 'joined', tableId: s.id, seat: 0, observe: false }); window.injectTable({ type: 'state', state: { ...s, now: Date.now() } }); }, state);
    const seen = () => page.$$eval('.seat', (ns) => ns.map((n) => ({ seat: Number(n.dataset.seat), mucked: !!n.querySelector('.cards.mucked'), vis: n.querySelector('.cards') ? getComputedStyle(n.querySelector('.cards')).visibility : 'none', cards: n.querySelectorAll('.cards .pcard').length })));
    await new Promise((r) => setTimeout(r, 900));
    assert.ok((await seen()).every((s) => !s.mucked), `${c.name}: nothing is mucked while the hands are being shown`);
    await page.waitForFunction((n) => document.querySelectorAll('.seat .cards.mucked').length === n, { timeout: 8000 }, losers.length).catch(() => {});
    await new Promise((r) => setTimeout(r, 500));
    const after = await seen();
    assert.deepEqual(after.filter((s) => s.mucked).map((s) => s.seat).sort(), losers, `${c.name}: only the losing hands are mucked`);
    for (const seat of losers) assert.equal(after.find((s) => s.seat === seat).vis, 'hidden', `${c.name}: seat ${seat} no longer shows its cards`);
    for (const seat of [0, ...winners]) assert.equal(after.find((s) => s.seat === seat).vis, 'visible', `${c.name}: seat ${seat} keeps its cards up`);
    await page.screenshot({ path: path.join(artifacts, `muck-${c.name.replace(/\W+/g, '-')}.png`) });
  }
  assert.deepEqual(errors, []);
  console.log('phone table overlap smoke: ok');
} finally {
  await browser?.close();
  await sandbox.close?.();
}
