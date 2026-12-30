// Disposable local users/chips only. No payment credentials or provider calls.
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import net from 'node:net';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';
import { startServer } from '../server/test-helpers.js';
import { sandboxEnvironment } from './contributor-sandbox.mjs';
import { createOrganizerChips } from '../server/organizer-chips.js';

const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/free-chips');
await mkdir(artifacts, { recursive: true });
let srv, web, browser, currentPage;
const checks = [], errors = [];
try {
  const webPort = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); }); });
  const fixtureEnv = sandboxEnvironment('', 'funding-disposable-admin');
  delete fixtureEnv.GGPOKER_DATA;
  srv = await startServer({ env: { ...fixtureEnv,
    GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_PUBLIC_ORIGIN: `http://127.0.0.1:${webPort}`, ORGANIZER_NERVIXPAY_CONNECTIONS: '{}', NERVIXPAY_CLUB_TOKEN: '', NERVIXPAY_CLUB_MERCHANT_ID: '', NERVIXPAY_API_KEY: '' } });
  // startServer allocates the database location; don't override it with the sandbox helper.
  const post = async (route, token, body) => {
    const result = await srv.post(route, { token, body }); assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data;
  };
  const owner = await post('/api/auth/register', null, { login: 'funding_owner', nick: 'Emerald host', password: 'disposable-funding-pass' });
  const member = await post('/api/auth/register', null, { login: 'funding_member', nick: 'Chip requester', password: 'disposable-funding-pass' });
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000'); // The fixture and its server write from separate processes.
  db.prepare("INSERT INTO organizer_billing_memberships VALUES(?,'organizer',1,'2099-01-01T00:00:00.000Z')").run(owner.user.id);
  const chips = createOrganizerChips({ db });
  db.exec('BEGIN IMMEDIATE');
  chips.grantMembership({ organizerId: owner.user.id, reference: 'disposable-member-grant' });
  db.exec('COMMIT');
  await post('/api/organizers/me/profile', owner.token, { name: 'Emerald funding club', description: 'Disposable test club', entryFeeCents: 0 });
  await post(`/api/organizers/${owner.user.id}/knock`, member.token, { message: 'Please approve.' });
  db.prepare("UPDATE organizer_club_members SET status='approved' WHERE organizer_id=? AND user_id=?").run(owner.user.id, member.user.id);
  const app = path.resolve(import.meta.dirname, '..');
  web = await createServer({ root: app, configFile: path.join(app, 'vite.config.ts'), envDir: srv.dataDir, cacheDir: path.join(srv.dataDir, 'vite'),
    optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
    server: { host: '127.0.0.1', port: webPort, strictPort: true, open: false, proxy: { '/api': { target: srv.base, changeOrigin: true }, '/ws': { target: srv.base.replace('http:', 'ws:'), ws: true, changeOrigin: true } } } });
  await web.listen(); const url = web.resolvedUrls.local[0];
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || (existsSync(mac) ? mac : execFileSync('which', ['google-chrome'], { encoding: 'utf8' }).trim()), headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const makePage = async (token, route) => {
    const context = await browser.createBrowserContext(), page = await context.newPage(); currentPage = page;
    page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
    await page.evaluateOnNewDocument(token => { localStorage.setItem('ggpoker.token', token); sessionStorage.setItem('ggpoker.entered', '1'); localStorage.setItem('ggpoker.welcomeSeen', '1'); }, token);
    await page.setViewport({ width: 390, height: 950 }); await page.goto(url + '#' + route);
    await page.waitForSelector('.ls', { hidden: true }); await page.waitForSelector('.funding-panel');
    return page;
  };
  const click = async (page, text, scope = '.funding-panel') => {
    currentPage = page;
    await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
    await page.waitForFunction((text, scope) => [...document.querySelectorAll(scope + ' button')].some(b => b.textContent.trim() === text && !b.disabled), {}, text, scope);
    const handle = await page.evaluateHandle((text, scope) => [...document.querySelectorAll(scope + ' button')].find(b => b.textContent.trim() === text && !b.disabled), text, scope);
    assert.ok(handle.asElement(), text); await handle.asElement().click(); await handle.dispose();
  };
  const playerPage = await makePage(member.token, `/organizers?club=${owner.user.id}`);
  const checkoutUrl = await playerPage.evaluate(async () => (await import('/src/lib/organizer-funding-api.ts')).fundingCheckout({paymentLinkId:'11111111-1111-4111-8111-111111111111',reference:'funding:browser-test'}));
  assert.equal(new URL(checkoutUrl).searchParams.get('prefer'), 'bnb:USDC');
  checks.push('Organizer checkout prefers BSC USDC without creating a payment');
  assert.equal(await playerPage.$('.cashout-panel'), null, 'No cash-out for a player with nothing open');
  const text = page => page.evaluate(() => document.body.innerText);
  assert.match(await text(playerPage), /your organizer sends them from their own stack/);
  await click(playerPage, 'Send chip request');
  await playerPage.waitForFunction(() => document.querySelector('.funding-panel').textContent.includes('Awaiting organizer'));
  const ownerPage = await makePage(owner.token, '/organiser?tab=transfers');
  await ownerPage.waitForFunction(() => document.querySelector('.funding-panel').textContent.includes('Chip requester'));
  const words = await text(ownerPage);
  for (const gone of [/Create payment link/, /Offer session credit/, /Request buyback/, /REAL-MONEY CLUB PRICE/i, /Price in USD/]) assert.doesNotMatch(words, gone);
  for (const width of [320, 390, 1280]) for (const [page, name] of [[playerPage, 'player'], [ownerPage, 'organizer']]) {
    await page.setViewport({ width, height: 950 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name} fits ${width}`);
    await (await page.$('.funding-panel')).evaluate(n => n.scrollIntoView());
    await page.screenshot({ path: path.join(artifacts, `${name}-${width}.png`) });
  }
  await click(ownerPage, 'Credit from my stack');
  await ownerPage.waitForFunction(() => document.querySelector('.funding-panel').textContent.includes('Chips transferred'));
  assert.equal(chips.balance(owner.user.id, member.user.id), 20000);
  assert.equal(chips.balance(owner.user.id, member.user.id) + chips.balance(owner.user.id, owner.user.id), 100000);
  checks.push('A free request is approved once and all 100,000 chips are accounted for');
  // A cash-out from before the switch went off is still visible and can be cancelled.
  db.exec('BEGIN IMMEDIATE');
  chips.moveInTransaction({ organizerId: owner.user.id, from: `wallet:${member.user.id}`, to: 'payout:earlier', amount: 5000, kind: 'buyback_request', reference: 'buyback:earlier:request' });
  db.prepare("INSERT INTO organizer_chip_buybacks(id,organizer_id,requester_id,chips,payment_amount,payment_currency,payment_details,state,created_at,updated_at) VALUES ('earlier',?,?,5000,'1','USDT','Network: test','requested',datetime('now'),datetime('now'))").run(owner.user.id, member.user.id);
  db.exec('COMMIT');
  await playerPage.reload(); await playerPage.waitForSelector('.cashout-panel');
  assert.equal(await playerPage.$('.cashout-panel form'), null);
  await (await playerPage.$('.cashout-panel')).evaluate(n => n.scrollIntoView());
  await playerPage.screenshot({ path: path.join(artifacts, 'player-earlier-cashout.png') });
  await click(playerPage, 'Cancel cash-out', '.cashout-panel');
  await playerPage.waitForFunction(() => document.querySelector('.cashout-panel').textContent.includes('chips returned'));
  assert.equal(chips.balance(owner.user.id, member.user.id), 20000);
  checks.push('An earlier cash-out can be cancelled and returns its chips; no new one can be made');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ checks, errors }));
} catch (error) {
  if (currentPage) { console.error(await currentPage.$$eval('.funding-panel,.cashout-panel', nodes => nodes.map(node => node.textContent)).catch(() => 'Panel missing')); await currentPage.screenshot({path: path.join(artifacts, 'failure.png'), fullPage: true}); }
  throw error;
} finally {
  await browser?.close(); await web?.close(); await srv?.stop();
  if (srv) await rm(srv.dataDir, { recursive: true, force: true });
}
