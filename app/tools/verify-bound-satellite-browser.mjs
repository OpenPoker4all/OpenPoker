import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import puppeteer from 'puppeteer-core';
import { startServer } from '../server/test-helpers.js';

const [fixture, output] = process.argv.slice(2);
assert.ok(fixture && output, 'Provide a disposable satellite SQLite snapshot and an output directory');
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(fs.existsSync);
assert.ok(chrome, 'A local Chrome executable is required');
fs.mkdirSync(output, { recursive: true });
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bound-satellite-browser-'));
fs.copyFileSync(fixture, path.join(dataDir, 'ggpoker.db'));
const db = new DatabaseSync(path.join(dataDir, 'ggpoker.db'));
let server, browser;
try {
const source = db.prepare("SELECT t.* FROM tournaments t WHERE t.status='completed' AND t.ruleset='play_target_satellite' AND t.target_tournament_id IS NOT NULL").get();
assert.ok(source, 'Fixture must contain a completed bound target-stack satellite');
const target = db.prepare('SELECT * FROM tournaments WHERE id=?').get(source.target_tournament_id);
const derivedQualifiers = [...new Set(db.prepare('SELECT meta FROM hands WHERE tournament_id=? ORDER BY id').all(source.id)
  .flatMap(row => JSON.parse(row.meta).qualification?.awards || []))].sort((a, b) => a - b);
assert.ok(derivedQualifiers.length, 'Independently verified hand qualifications must not be empty');
const qualifiers = db.prepare("SELECT u.id,u.nick,u.login FROM satellite_target_receipts r JOIN users u ON u.id=r.user_id WHERE r.source_tournament_id=? AND r.status='registered' ORDER BY u.id").all(source.id);
assert.deepEqual(qualifiers.map(player => player.id), derivedQualifiers);
const isGuest = player => /^guest_[0-9a-f]{8}-[0-9a-f]{3}$/.test(player.login);
const guest = db.prepare("SELECT DISTINCT u.id,u.nick,u.login FROM transactions x JOIN users u ON u.id=x.user_id WHERE x.tournament_id=? AND x.kind='tourney_buyin'").all(source.id).find(isGuest);
assert.ok(guest, 'Fixture must retain the paid guest');
const clicked = qualifiers.find(isGuest) || qualifiers[0];
const snapshot = () => Object.fromEntries(['hands', 'transactions', 'users', 'tourney_regs', 'tourney_award_entries', 'satellite_target_receipts'].map(table => [table, db.prepare(table === 'users' ? 'SELECT id,balance,play_chips,tickets,gems FROM users ORDER BY id' : `SELECT * FROM ${table} ORDER BY rowid`).all()]));
// The accelerated fixture can include live rotation tables. Startup restores
// those even with scheduling off, so unrelated bot hands race the read-only
// check. Disable their recovery only in this disposable browser copy.
db.prepare("UPDATE tournaments SET enabled=0 WHERE status='running' AND id LIKE 'play-rotation-%' AND id NOT IN (?,?)").run(source.id, target.id);
const before = snapshot();
  server = await startServer({ dataDir, env: { DANGG_PLAY_ROTATION: '0', GGPOKER_SHOWCASE_TOURNAMENTS: '0', GGPOKER_SEED_DEMO: '0', GGPOKER_TOURNEY_SCHEDULER_MS: '600000' } });
  const token = await server.login('admin', 'admin123');
  browser = await puppeteer.launch({ headless: true, executablePath: chrome, args: ['--no-sandbox'] });
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.evaluateOnNewDocument(value => { localStorage.setItem('ggpoker.token', value); localStorage.setItem('ggpoker.welcomeSeen', '1'); sessionStorage.setItem('ggpoker.entered', '1'); }, token);
  await page.goto(`${server.base}/#/tournaments?id=${source.id}`);
  await page.waitForSelector('.ls-content:not([inert])');
  await page.waitForSelector('.tl-result-ticket', { visible: true });
  const rules = await page.$eval('.tl-rules', element => element.textContent);
  assert.ok(!rules.includes('last players standing'), 'Target-stack rules must explain qualification instead of last-player prizes');
  assert.match(rules, /qualif/i);
  assert.ok(rules.includes('1,800'), 'The configured qualifying stack is visible');
  const sourceRows = await page.$$eval('.tl-players tbody tr', rows => rows.map(row => row.textContent));
  assert.equal(sourceRows.length, 7); assert.ok(sourceRows.some(row => row.includes(guest.nick)));
  const ticketTargets = await page.$$eval('.tl-result-ticket', links => links.map(link => link.getAttribute('href')));
  assert.deepEqual(ticketTargets, qualifiers.map(() => `#/tournaments?id=${target.id}`));
  async function click(element) {
    await element.scrollIntoView();
    await page.waitForFunction(el => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }, { timeout: 2000 }, element);
    await element.click();
  }
  async function satellitesTab() {
    const tabs = await page.$$('.tl-left [role="tab"]');
    const labels = await Promise.all(tabs.map(tab => tab.evaluate(element => element.textContent.trim())));
    const tab = tabs[labels.indexOf('Satellites')]; assert.ok(tab);
    await click(tab);
  }
  await satellitesTab();
  const satelliteText = await page.$eval('.tl-left .tl-pane', element => element.textContent);
  assert.ok(!satelliteText.includes('target_stack:'), 'Satellite tab must not expose the internal ticket code');
  assert.ok(satelliteText.includes(target.name), 'Satellite tab names its bound destination');
  const ticket = await page.$(`.tl-result-ticket[aria-label=${JSON.stringify('Open ticket target for ' + clicked.nick)}]`);
  await ticket.scrollIntoView();
  await page.screenshot({ path: path.join(output, '390-source-results.png') });
  await click(ticket);
  await page.waitForFunction((id, names) => location.hash.endsWith(`id=${id}`) && document.querySelectorAll('.tl-players tbody tr').length === names.length && names.every(name => document.querySelector('.tl-players')?.textContent.includes(name)), {}, target.id, qualifiers.map(player => player.nick));
  assert.equal(await page.$$eval('.tl-players tbody tr', rows => rows.length), derivedQualifiers.length);
  await satellitesTab();
  await page.waitForFunction(name => document.querySelector('.tl-left .tl-pane')?.textContent.includes(name), {}, source.name);
  assert.ok(!(await page.$eval('.tl-left .tl-pane', element => element.textContent)).includes('No satellites feed'));
  await page.$eval('.tl-players', element => element.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(output, '390-target-detail.png') });
  assert.deepEqual(errors, []); assert.deepEqual(snapshot(), before, 'Viewing and clicking results creates no financial or registration changes');
  const report = { ok: true, width: 390, sourceId: source.id, targetId: target.id, paidGuest: guest, clickedQualifier: clicked, qualifiers, allSevenPlacesVisible: true, targetRulesCorrect: true, targetFeederVisible: true, noInternalTicketCode: true, noStateChanges: true };
  fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  if (browser) { const process = browser.process(); try { await browser.close(); } finally { process?.stdout?.destroy(); process?.stderr?.destroy(); } }
  try { await server?.stop(); } finally { db.close(); fs.rmSync(dataDir, { recursive: true, force: true }); }
}
