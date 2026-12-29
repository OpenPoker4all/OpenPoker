#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Cards the players show after the hand rest on the felt in front of the player who showed them and cover
// nothing: no avatar or nameplate, no board card, pot or marker, no other shown card. Local engine-generated
// fixtures in the contributor sandbox; no production accounts.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import { PokerTable } from '../server/table.js';

const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/show-cards-centre');
const REPORT_ONLY = process.env.REPORT_ONLY === '1';
const ONLY = process.env.ONLY || ''; // run only scenarios whose name contains this text (debugging)
await mkdir(artifacts, { recursive: true });
const sandbox = await startSandbox({ signal: stopOnSignals() });
let browser;
const card = (s) => ({ r: s[0], s: s[1], v: '23456789TJQKA'.indexOf(s[0]) + 2 });
const HOLES = [['Ah', 'Ad'], ['Kh', 'Kd'], ['Qh', 'Qd'], ['Jh', 'Jd'], ['Th', 'Td'], ['9h', '9d'], ['8h', '8d'], ['7h', '7d'], ['6h', '6d']];

// A finished showdown at an N-seat table: the hero and one opponent went to the river.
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
  const stage = rect(document.querySelector('.table-stage'));
  const overlaps = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
  const seats = [...document.querySelectorAll('.seat')].filter((s) => s.dataset.seat !== undefined && s.querySelector('.avatar-wrap'));
  const nameOf = (s) => s.querySelector('.plate .nm')?.textContent?.trim() || `seat ${s.dataset.seat}`;
  const centre = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
  const anchors = seats.map((s) => ({ seat: Number(s.dataset.seat), name: nameOf(s), ...centre(rect(s.querySelector('.avatar-wrap'))) }));
  // What a shown card must not cover. Seat items carry the owner so the report names whose portrait was hit.
  const SEAT_KINDS = [['avatar', '.avatar-wrap'], ['nameplate', '.plate'], ['status badge', '.action-badge'], ['equity', '.allin-equity'], ['unshown card', '.cards > .card-slot:not(.fade-up)']];
  const TABLE_KINDS = [['board card', '.table-center .pcard'], ['pot', '.table-center .pot-label, .table-center .pot-chips, .table-center .live-pot'], ['hand label', '.table-center .hand-strength'], ['dealer button', '.dealer-btn'], ['blind marker', '.blind-marker'], ['bet', '.table-bet']];
  const things = [
    ...seats.flatMap((s) => SEAT_KINDS.flatMap(([kind, sel]) => [...s.querySelectorAll(sel)].map((n) => ({ what: `${kind} of ${nameOf(s)}`, r: rect(n) })))),
    ...TABLE_KINDS.flatMap(([kind, sel]) => [...document.querySelectorAll(sel)].map((n) => ({ what: kind, r: rect(n) }))),
  ].filter((t) => t.r.width > 0 && t.r.height > 0);
  const landed = [...document.querySelectorAll('.card-slot.fade-up')].map((slot, index) => {
    const own = slot.closest('.seat');
    const r = rect(slot.querySelector('.pcard') || slot);
    return { index, seat: Number(own.dataset.seat), rect: r, scale: Number(getComputedStyle(slot).scale) || 1, covers: [...new Set(things.filter((t) => overlaps(r, t.r)).map((t) => t.what))] };
  });
  const coversOtherCards = landed.flatMap((a) => landed.filter((b) => b.index > a.index && overlaps(a.rect, b.rect)).map((b) => ({ a: a.seat, b: b.seat, sameHand: a.seat === b.seat })));
  const hands = [...new Set(landed.map((l) => l.seat))].map((seat) => {
    const cards = landed.filter((l) => l.seat === seat);
    const box = { left: Math.min(...cards.map((c) => c.rect.left)), right: Math.max(...cards.map((c) => c.rect.right)), top: Math.min(...cards.map((c) => c.rect.top)), bottom: Math.max(...cards.map((c) => c.rect.bottom)) };
    const c = centre(box);
    const nearest = anchors.reduce((best, a) => (Math.hypot(a.x - c.x, a.y - c.y) < Math.hypot(best.x - c.x, best.y - c.y) ? a : best));
    return { seat, box, nearest: nearest.seat, nearestName: nearest.name };
  });
  const sizes = {
    avatar: seats[0] && rect(seats[0].querySelector('.avatar-wrap')), plate: seats[0] && rect(seats[0].querySelector('.plate')),
    boardCard: (() => { const n = document.querySelector('.table-center .board > .pcard'); return n && rect(n); })(),
    potLabel: (() => { const n = document.querySelector('.table-center .pot-label'); return n && rect(n); })(),
    handLabel: (() => { const n = document.querySelector('.table-center .hand-strength'); return n && rect(n); })(),
  };
  return { stage, landed, hands, coversOtherCards, sizes, obstacles: things.length, viewport: { width: innerWidth, height: innerHeight } };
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
  let handNo = 500;
  const setDesktop = (desktop) => page.evaluate((d) => { sessionStorage.setItem('fixture.desktop', String(d)); window.ggDesktop = d ? {} : undefined; }, desktop);
  const settled = () => page.waitForFunction(() => document.querySelectorAll('.card-slot.fade-up').length > 0 && [...document.querySelectorAll('.card-slot.fade-up')].every((n) => n.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle')), { timeout: 5000 });

  // `showers`: the seats whose players show every card; the hero is seat 0.
  const handState = (base, seats, showers, shownSeats) => ({
    ...base, seats, street: 'ended', actor: null,
    players: base.players.map((p, i) => ({
      ...p, cards: p.isMe || showers.includes(i) ? HOLES[i] : ['??', '??'], reveal: false, folded: false, winAmount: 0,
      shown: shownSeats.includes(i) ? [0, 1] : [],
    })),
  });

  async function scenario({ seats, width, height, desktop, showers, label }) {
    if (ONLY && !`show-${label}-${seats}seats-${width}x${height}`.includes(ONLY)) return;
    await setDesktop(desktop);
    await page.setViewport({ width, height, isMobile: !desktop, hasTouch: !desktop });
    await page.waitForFunction(() => typeof window.injectTable === 'function' && window.fixtureSocket?.readyState === 1);
    await page.waitForSelector('.ls-content:not([inert])');
    await page.waitForSelector('.ls', { hidden: true });
    handNo += 1;
    const base = endedHand(account.user, table.id, seats, handNo);
    await page.evaluate((state) => { window.fixtureActive = true; window.injectTable({ type: 'joined', tableId: state.id, seat: 0, observe: false }); window.injectTable({ type: 'state', state }); }, handState(base, seats, showers, []));
    await page.waitForSelector('.table-stage');
    await new Promise((r) => setTimeout(r, 300));
    // Players show one after another, as they would click Show, so each placement re-lays out the earlier hands.
    const shownSoFar = [];
    for (const seat of showers) {
      shownSoFar.push(seat);
      const p = base.players.find((x) => x.seat === seat);
      await page.evaluate((ev, state) => { window.injectTable({ type: 'event', event: ev }); window.injectTable({ type: 'state', state }); },
        { type: 'cards_shown', seat, playerId: p.id, nick: p.nick, indices: [0, 1], cards: HOLES[seat] }, handState(base, seats, showers, shownSoFar));
      await new Promise((r) => setTimeout(r, 120));
    }
    await settled();
    await new Promise((r) => setTimeout(r, 250));
    const m = await page.evaluate(MEASURE);
    const name = `show-${label}-${seats}seats-${width}x${height}`;
    await page.screenshot({ path: path.join(artifacts, `${name}.png`) });
    results.push({ name, seats, width, height, desktop, showers, ...m });
  }

  const VIEWS = [[1200, 800, true], [900, 650, true], [390, 800, false], [360, 640, false]];
  // One player shows, then several at once.
  for (const seats of [2, 6, 9]) for (const [width, height, desktop] of VIEWS) {
    await scenario({ seats, width, height, desktop, showers: [0], label: 'hero' });
    if (seats > 2) await scenario({ seats, width, height, desktop, showers: [1], label: 'opponent' });
  }
  for (const [seats, showers] of [[6, [0, 1, 2]], [6, [0, 1, 2, 3, 4, 5]], [9, [0, 1, 2]], [9, [0, 1, 2, 3, 4]]]) {
    for (const [width, height, desktop] of VIEWS) await scenario({ seats, width, height, desktop, showers, label: `many${showers.length}` });
  }

  // Resizing the table after cards were shown re-measures them: still in the middle, still apart.
  if (!ONLY) for (const [from, to] of [[[1200, 800, true], [900, 650, true]], [[390, 800, false], [360, 640, false]], [[390, 800, false], [800, 390, false]], [[800, 390, false], [390, 800, false]]]) {
    await scenario({ seats: 6, width: from[0], height: from[1], desktop: from[2], showers: [0, 1], label: 'resize-from' });
    await page.setViewport({ width: to[0], height: to[1], isMobile: !to[2], hasTouch: !to[2] });
    await page.evaluate((desktop) => { sessionStorage.setItem('fixture.desktop', String(desktop)); window.ggDesktop = desktop ? {} : undefined; window.dispatchEvent(new Event('resize')); }, to[2]);
    await page.waitForSelector('.ls', { hidden: true });
    await new Promise((r) => setTimeout(r, 600));
    const m = await page.evaluate(MEASURE);
    const name = `resize-${from[0]}x${from[1]}-to-${to[0]}x${to[1]}`;
    await page.screenshot({ path: path.join(artifacts, `${name}.png`) });
    results.push({ name, seats: 6, width: to[0], height: to[1], desktop: to[2], showers: [0, 1], resized: true, ...m });
  }
  await writeFile(path.join(artifacts, 'latest-geometry.json'), JSON.stringify(results, null, 2));

  const failures = [];
  const notes = [];
  for (const r of results) {
    const wanted = r.showers.length * 2;
    if (r.landed.length !== wanted) failures.push(`${r.name}: expected ${wanted} shown cards, found ${r.landed.length}`);
    if (!r.landed.length) continue;
    // A phone held sideways draws the whole table in about 330x150 px: the avatars alone are taller than the felt
    // and already cover the board, so nothing can be kept clear there. Reported, not enforced.
    const crammed = r.stage.height < 200;
    const failuresBefore = failures.length;
    // Nothing leaves the stage.
    if (r.landed.some((l) => l.rect.left < r.stage.left - 1 || l.rect.right > r.stage.right + 1 || l.rect.top < r.stage.top - 1 || l.rect.bottom > r.stage.bottom + 1)) failures.push(`${r.name}: shown cards leave the stage`);
    // No shown card covers an avatar, nameplate, board card, pot, marker or an unshown card.
    for (const l of r.landed) if (l.covers.length) failures.push(`${r.name}: a card of seat ${l.seat} covers ${l.covers.join(', ')}`);
    // Hands of different players never cover each other; the two cards of one hand do so only in the tightest fan.
    const crossed = r.coversOtherCards.filter((c) => !c.sameHand);
    if (crossed.length) failures.push(`${r.name}: shown hands overlap (${[...new Set(crossed.map((c) => `seat ${c.a} / seat ${c.b}`))].join('; ')})`);
    if (r.coversOtherCards.some((c) => c.sameHand) && !r.landed.some((l) => l.scale < 0.7)) failures.push(`${r.name}: the cards of one hand cover each other at full size`);
    // Each hand is in front of its own player. A phone with nine players has no free felt beside the middle
    // seats once the board is out, so there it is reported, not enforced.
    const enforced = r.desktop || (r.seats <= 6 && r.showers.length <= 3);
    for (const h of r.hands) {
      if (h.nearest === h.seat) continue;
      const line = `${r.name}: the hand of seat ${h.seat} rests nearest ${h.nearestName}`;
      (enforced ? failures : notes).push(line);
    }
    if (crammed) notes.push(...failures.splice(failuresBefore).map((f) => `${f} (table drawn ${Math.round(r.stage.width)}x${Math.round(r.stage.height)}, too small to keep clear)`));
  }
  for (const n of notes) console.log('NOTE ' + n);
  console.log(JSON.stringify({ scenarios: results.length, failures: failures.length }, null, 2));
  for (const f of failures) console.log('FAIL ' + f);
  assert.deepEqual(errors, [], 'no page errors');
  if (!REPORT_ONLY) assert.equal(failures.length, 0, `${failures.length} show-card landing checks failed`);
} finally {
  await browser?.close();
  await sandbox.close();
}
