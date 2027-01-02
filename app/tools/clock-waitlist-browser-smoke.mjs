// Run after pnpm build with CHROME_PATH set. Only uses disposable Play Money fixtures.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { startServer, seatHumans, writeFixture } from '../server/test-helpers.js';

const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '3600000' } });
const id = 'clock-smoke';
const tableId = 'queue-smoke';
const sockets = [];
let browser;
try {
  const admin = await srv.login('admin', 'admin123');
  const create = async (path, body) => {
    const response = await srv.post('/api/admin/' + path, { token: admin, body });
    assert.equal(response.status, 200);
  };
  await create('tables', { id: tableId, name: 'Queue smoke', game: 'holdem', sb: 50, bb: 100,
    min_buyin: 2000, max_buyin: 4000, seats: 2, sort: 0 });
  await create('tournaments', { id, name: 'Clock smoke', buyin: 0, fee: 0, gtd: 0, starting_stack: 10000,
    start_at: new Date(Date.now() + 3600000).toISOString(), status: 'registering', max_players: 100, blind_speed: 4, late_reg: 15 });
  const players = [];
  for (const login of ['North', 'South', 'West', 'East', 'Watcher']) {
    const { token } = (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'fixture-only-123' } })).data;
    if (login !== 'Watcher') assert.equal((await srv.post('/api/tournaments/' + id + '/register', { token })).status, 200);
    players.push(token);
  }
  // Start far from a break even if this test crosses a UTC hour.
  writeFixture(srv.dataDir, db => db.prepare(`UPDATE tournaments SET payout_curve='gg', structure_type='regular',
    break_every_min=60, break_sync_min=?, break_len_min=5 WHERE id=?`).run((new Date().getUTCMinutes() + 30) % 60, id));
  srv.makeDue(id);
  assert.equal((await srv.post('/api/tournaments/' + id + '/play', { token: players[0] })).status, 200);
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, pipe: true });
  const watcher = players.at(-1);
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(token => {
    if (location.protocol !== 'http:') return;
    localStorage.setItem('ggpoker.token', token);
    localStorage.setItem('openplayers.intro-seen', '1');
    localStorage.setItem('ggpoker.welcomeSeen', '1');
    sessionStorage.setItem('ggpoker.entered', '1');
  }, watcher);
  for (const width of [1440, 390]) {
    await page.setViewport({ width, height: 844, isMobile: width === 390, hasTouch: width === 390 });
    await page.goto(srv.base + '/#/tournaments?id=' + id);
    await page.waitForSelector('.tl-ring--late em', { visible: true });
    const timers = await page.$$eval('.tl-ring--late em', nodes => nodes.filter(n => n.getClientRects().length).map(n => n.innerText));
    assert.match(timers.join(' '), /Break in .*Next /);
  }
  for (const token of players.slice(0, 2)) {
    const socket = srv.socket(token);
    sockets.push(socket);
    await socket.opened;
  }
  await seatHumans(sockets, tableId, 2000);
  const balance = await srv.balance(watcher);
  await page.goto('about:blank');
  await page.goto(srv.base + '/#/?game=holdem');
  const stake = '.ms-main[aria-label^="0.50 / 1, Heads-up"]';
  await page.waitForSelector(stake, { visible: true });
  const tap = async selector => {
    const button = await page.waitForSelector(selector, { visible: true });
    await button.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForFunction(sel => {
      const node = document.querySelector(sel);
      const { x, y, width, height } = node.getBoundingClientRect();
      return !node.disabled && node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }, {}, selector);
    await button.tap();
  };
  await tap(stake);
  const row = '.mt-row[aria-label^="Queue smoke"]';
  const expectAction = label => page.waitForFunction((selector, text) =>
    document.querySelector(selector)?.innerText.includes(text), {}, row, label);
  await expectAction('Join list');
  await tap(row);
  await expectAction('#1 · Leave');
  const queues = async () => (await srv.get('/api/waitlists/me', { token: watcher })).data.queues;
  assert.equal((await queues())[0].tableId, tableId);
  await tap(row);
  await expectAction('Join list');
  assert.deepEqual(await queues(), []);
  assert.equal(await srv.balance(watcher), balance);
  console.log('Late registration timers visible at both sizes. Phone joined and left the selected table queue without a buy-in.');
} finally {
  await browser?.close();
  for (const socket of sockets) await socket.close();
  await srv.stop();
}
