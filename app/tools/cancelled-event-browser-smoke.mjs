// A cancelled event must not advertise a prize or a guarantee. The server keeps the guarantee on a
// cancelled row (an underfilled event is cancelled with it), so this renders the desktop list, its
// detail panel and the lobby for such an event, next to an open event with the same guarantee that
// must keep every label.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import { writeFixture } from '../server/test-helpers.js';

const HOUR_MS = 3_600_000;
const GUARANTEE = 100_000;
const CANCELLED = { id: 'cancelled-pool-browser', name: 'Cancelled with a guarantee' };
const OPEN = { id: 'open-pool-browser', name: 'Open with a guarantee' };
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/cancelled-event');
fs.mkdirSync(artifacts, { recursive: true });

const sandbox = await startSandbox({ signal: stopOnSignals() });
let browser;
try {
  const response = await fetch(sandbox.api + '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ login: 'admin', password: sandbox.password }),
  });
  const admin = await response.json();
  assert.ok(response.ok, JSON.stringify(admin));

  // Disposable Play Money rows, as the server leaves them: nothing is entered, paid or refunded here.
  writeFixture(path.join(sandbox.directory, 'data'), (db) => {
    const insert = db.prepare(`INSERT INTO tournaments(id,name,game,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,enabled)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)`);
    insert.run(CANCELLED.id, CANCELLED.name, 'holdem', 1000, 100, GUARANTEE, new Date(Date.now() - HOUR_MS).toISOString(), 'cancelled', 9, 0, 1000, 5, 0);
    insert.run(OPEN.id, OPEN.name, 'holdem', 1000, 100, GUARANTEE, new Date(Date.now() + 24 * HOUR_MS).toISOString(), 'registering', 9, 0, 1000, 5, 0);
  });

  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || (fs.existsSync(MAC_CHROME) ? MAC_CHROME : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim()),
    headless: true, args: ['--no-sandbox'],
  });
  const errors = [];
  const open = async (route) => {
    const page = await browser.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewport({ width: 1280, height: 1000 });
    await page.evaluateOnNewDocument((token) => {
      localStorage.setItem('ggpoker.token', token); localStorage.setItem('ggpoker.welcomeSeen', '1'); sessionStorage.setItem('ggpoker.entered', '1');
    }, admin.token);
    await page.goto(sandbox.url + route);
    await page.waitForSelector('.ls', { hidden: true });
    return page;
  };

  // The list row and the detail panel beside it.
  const list = await open('/#/tournaments');
  const shownInList = async (event) => {
    const row = await list.waitForFunction((name) => [...document.querySelectorAll('.tref-row')]
      .find((candidate) => candidate.querySelector('.tref-name-line b')?.textContent === name) || null, {}, event.name);
    await row.asElement().click();
    await list.waitForFunction((element) => element.classList.contains('on'), {}, row);
    const shown = await list.evaluate((element) => {
      const value = (label) => [...document.querySelectorAll('.tref-kv')].find((kv) => kv.querySelector('span')?.textContent === label)?.querySelector('b')?.textContent ?? null;
      return {
        rowPrize: element.querySelector('.tref-prize-amount')?.textContent ?? null,
        rowGuaranteeTag: !!element.querySelector('.tref-prize-gtd'),
        panelPrize: document.querySelector('.tref-detail-prize')?.textContent ?? null,
        panelGuaranteed: !!document.querySelector('.tref-detail-prize em'),
        guarantee: value('Guarantee'), overlay: value('Overlay'),
      };
    }, row);
    await row.dispose();
    return shown;
  };
  const NON_ZERO = /[1-9]/;

  const openShown = await shownInList(OPEN);
  assert.ok(openShown.rowGuaranteeTag, 'an open event keeps the GTD tag on its row');
  assert.ok(openShown.panelGuaranteed, 'and "Guaranteed" in its detail panel');
  assert.match(openShown.rowPrize, NON_ZERO);
  assert.match(openShown.guarantee, NON_ZERO);
  assert.equal(openShown.overlay, openShown.guarantee, 'without entries the full open guarantee is an overlay');

  const cancelledShown = await shownInList(CANCELLED);
  await list.screenshot({ path: path.join(artifacts, 'cancelled-list-detail.png') });
  assert.equal(cancelledShown.rowPrize, '—', 'the row shows a dash, not the guarantee');
  assert.equal(cancelledShown.rowGuaranteeTag, false, 'no GTD tag on the row');
  assert.equal(cancelledShown.panelGuaranteed, false, 'no "Guaranteed" in the detail panel');
  assert.match(cancelledShown.panelPrize, /No prize pool/);
  assert.doesNotMatch(cancelledShown.guarantee, NON_ZERO, `Guarantee row: ${cancelledShown.guarantee}`);
  assert.doesNotMatch(cancelledShown.overlay, NON_ZERO, `Overlay row: ${cancelledShown.overlay}`);
  await list.close();

  // The lobby of each event.
  const shownInLobby = async (event) => {
    const page = await open('/#/tournaments?id=' + event.id);
    const guaranteed = await page.waitForFunction(() => {
      const term = [...document.querySelectorAll('.tl-window dt')].find((dt) => dt.textContent === 'Guaranteed');
      return term ? term.nextElementSibling.textContent : null;
    });
    const shown = { guaranteed: await guaranteed.jsonValue(), text: await page.$eval('.tl-window', (lobby) => lobby.innerText) };
    if (event === CANCELLED) await page.screenshot({ path: path.join(artifacts, 'cancelled-lobby.png') });
    await page.close();
    return shown;
  };
  assert.match((await shownInLobby(OPEN)).guaranteed, NON_ZERO, 'an open event quotes its guarantee in the lobby');
  const cancelledLobby = await shownInLobby(CANCELLED);
  assert.equal(cancelledLobby.guaranteed, '—', 'the lobby quotes no guarantee');
  assert.match(cancelledLobby.text, /no prize pool/i, 'the lobby header says so (its labels are shown in capitals)');

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, checked: ['list row', 'detail panel', 'lobby'], openKeeps: openShown, cancelledShows: cancelledShown }));
} finally { await browser?.close(); await sandbox.close(); }
