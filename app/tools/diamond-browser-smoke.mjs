// Disposable local users/chips only. No payment credentials or provider calls.
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import net from 'node:net';
import puppeteer from 'puppeteer-core';
import { createServer } from 'vite';
import { openFixtureDb, startServer } from '../server/test-helpers.js';
import { sandboxEnvironment } from './contributor-sandbox.mjs';
import { createOrganizerChips } from '../server/organizer-chips.js';

const artifacts = path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/diamonds');
await mkdir(artifacts, { recursive: true });
let srv, web, browser, currentPage;
const checks = [], errors = [];
try {
  const webPort = await new Promise((resolve, reject) => { const probe = net.createServer(); probe.once('error', reject); probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); }); });
  const fixtureEnv = sandboxEnvironment('', 'funding-disposable-admin');
  delete fixtureEnv.GGPOKER_DATA;
  srv = await startServer({ env: { ...fixtureEnv, GGPOKER_DIAMONDS: 'on',
    GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_PUBLIC_ORIGIN: `http://127.0.0.1:${webPort}`, ORGANIZER_NERVIXPAY_CONNECTIONS: '{}', NERVIXPAY_CLUB_TOKEN: '', NERVIXPAY_CLUB_MERCHANT_ID: '', NERVIXPAY_API_KEY: '' } });
  // startServer allocates the database location; don't override it with the sandbox helper.
  const post = async (route, token, body) => {
    const result = await srv.post(route, { token, body }); assert.equal(result.status, 200, JSON.stringify(result.data)); return result.data;
  };
  const owner = await post('/api/auth/register', null, { login: 'funding_owner', nick: 'Emerald host', password: 'disposable-funding-pass' });
  const member = await post('/api/auth/register', null, { login: 'funding_member', nick: 'Chip requester', password: 'disposable-funding-pass' });
  const db = openFixtureDb(srv.dataDir); // Waits for the server's writers: the fixture and its server share this database.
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
  const slug = db.prepare('SELECT slug FROM organizer_club_slugs WHERE owner_id=?').get(owner.user.id).slug, clubPage = `/c/${slug}`;
  const answered = new Map();
  const makePage = async (token, route) => {
    const context = await browser.createBrowserContext(), page = await context.newPage(); currentPage = page; page.setDefaultTimeout(12_000);
    page.setDefaultNavigationTimeout(60_000); // the first visit compiles the whole app
    page.on('response', response => { if (response.url().endsWith('/api/marketplace/diamonds/me')) answered.set(page, true); });
    page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.accept());
    await page.evaluateOnNewDocument(token => { localStorage.setItem('ggpoker.token', token); sessionStorage.setItem('ggpoker.entered', '1'); localStorage.setItem('ggpoker.welcomeSeen', '1'); }, token);
    await page.setViewport({ width: 390, height: 950 }); await page.goto(url + '#' + route);
    await page.waitForSelector('.ls', { hidden: true });
    return page;
  };
  const open = async (page, route) => { currentPage = page; await page.goto(url + '#' + route); answered.delete(page); await page.reload(); await page.waitForSelector('.ls', { hidden: true }); };
  const click = async (page, text, scope = '.diamond-workspace') => {
    currentPage = page;
    await page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));
    await page.waitForFunction((text, scope) => [...document.querySelectorAll(scope + ' button')].some(b => b.textContent.trim() === text && !b.disabled), {}, text, scope);
    const handle = await page.evaluateHandle((text, scope) => [...document.querySelectorAll(scope + ' button')].find(b => b.textContent.trim() === text && !b.disabled), text, scope);
    assert.ok(handle.asElement(), text); await handle.asElement().click(); await handle.dispose();
  };
  const fill = async (page, form, values) => { currentPage = page; await page.waitForSelector(`form[aria-label="${form}"]`); await page.$$eval(`form[aria-label="${form}"] input`, (nodes, values) => nodes.forEach((node, i) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, values[i]); node.dispatchEvent(new Event('input', { bubbles: true })); }), values); };
  const says = (page, text, selector = '.diamond-workspace') => { currentPage = page; return page.waitForFunction((text, selector) => document.querySelector(selector)?.textContent.includes(text), {}, text, selector); };
  // Crossing between the phone and the desktop layout rebuilds the page and loads its data again.
  const settled = (page, selector) => page.waitForFunction(selector => {
    const node = document.querySelector(selector), seen = window.__settled;
    if (!node || seen?.node !== node) { window.__settled = node && { node, at: performance.now() }; return false; }
    return performance.now() - seen.at > 700;
  }, {}, selector);
  const resize = async (page, width, selector) => { await page.setViewport({ width, height: 950 }); await settled(page, selector); };
  const shots = async (page, name, selector, route) => {
    currentPage = page;
    for (const width of [320, 390, 1280]) {
      await resize(page, width, selector);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${name} fits ${width}`);
      // The rebuild after a width change can come late, so everything is read in one step, with the panel there.
      const { wide, squeezed } = await (await page.waitForFunction(selector => {
        const panel = document.querySelector(selector); if (!panel) return false;
        panel.scrollIntoView({ block: 'start' });
        return { wide: [...panel.querySelectorAll('button,input,p,li,blockquote')].filter(node => { const box = node.getBoundingClientRect(); return box.width && (box.left < -1 || box.right > innerWidth + 1); }).length,
          squeezed: [...panel.querySelectorAll('button')].filter(node => node.getBoundingClientRect().height > 60).map(node => node.textContent) };
      }, {}, selector)).jsonValue();
      assert.equal(wide, 0, `${name}: nothing is cut off at ${width}`);
      assert.deepEqual(squeezed, [], `${name}: every button keeps its text on one line at ${width}`);
      await page.screenshot({ path: path.join(artifacts, `${name}-${width}.png`) });
    }
    // The rebuild after a width change can come late on a busy machine: whatever follows starts from a fresh page.
    await page.setViewport({ width: 390, height: 950 }); await open(page, route);
  };
  const balances = () => [chips.balance(owner.user.id, owner.user.id), chips.balance(owner.user.id, member.user.id)];
  chips.transfer({ organizerId: owner.user.id, fromUserId: owner.user.id, toUserId: member.user.id, amount: 30_000, idempotencyKey: 'diamond-fixture' });

  // The panel has had its answer from the server and still shows nothing.
  const accountLoaded = async page => { currentPage = page; for (let i = 0; i < 100 && !answered.get(page); i++) await new Promise(resolve => setTimeout(resolve, 100)); assert.ok(answered.get(page), 'the Diamond account was loaded'); await new Promise(resolve => setTimeout(resolve, 500)); };
  // Without the plug-in neither side sees anything about Diamonds.
  const ownerPage = await makePage(owner.token, '/organiser?tab=transfers'), playerPage = await makePage(member.token, clubPage);
  await playerPage.waitForFunction(() => document.body.textContent.includes('Emerald funding club'));
  await Promise.all([ownerPage, playerPage].map(accountLoaded));
  for (const page of [ownerPage, playerPage]) assert.equal(await page.$('.diamond-workspace'), null);
  checks.push('Without the plug-in, neither the organizer nor the player sees Diamonds');

  await open(ownerPage, '/marketplace');
  const card = '#product-diamond-plugin h3 button';
  const openCard = async page => { currentPage = page; await page.waitForSelector(card); await page.$eval(card, node => node.click()); await page.waitForSelector('.diamond-plugin button'); };
  const productCard = '#product-diamond-plugin', unused = 'Diamonds have no use yet.';
  await ownerPage.waitForSelector(productCard);
  const look = (id) => ownerPage.$eval(`#product-${id}`, node => ['.mp-status', '.mp-cover-category', '.mp-product-delivery', '.mp-product-creator', '.mp-price', '.mp-card-cta'].map(part => node.querySelector(part)?.textContent));
  assert.deepEqual(await look('diamond-plugin'), await look('casino-blackjack'), 'the card reads like the casino plug-ins');
  for (const id of ['diamond-plugin', 'casino-blackjack']) await (await ownerPage.$(`#product-${id}`)).screenshot({ path: path.join(artifacts, `card-${id}.png`) });
  await openCard(ownerPage); await says(ownerPage, 'By DansiDanutz', productCard); await says(ownerPage, 'Free Marketplace plugin by DansiDanutz', '.mp-modal'); await says(ownerPage, unused, '.mp-modal');
  await says(ownerPage, 'I follow the laws that apply to me', '.diamond-plugin');
  await shots(ownerPage, 'add-plugin', '.diamond-plugin', '/marketplace'); await openCard(ownerPage);
  await click(ownerPage, 'Accept and add to my club', '.diamond-plugin');
  await says(ownerPage, 'The Diamond plug-in is in your club.', '.diamond-plugin');
  await click(ownerPage, 'Manage Diamonds', '.diamond-plugin');
  await ownerPage.waitForSelector('.diamond-workspace');
  checks.push('The organizer accepts the statement and adds the plug-in by DansiDanutz from the Marketplace');

  await says(ownerPage, unused);
  await fill(ownerPage, 'Buy stock', ['3']); await says(ownerPage, '28,500'); await click(ownerPage, 'Buy stock'); await says(ownerPage, 'The Diamonds are in your stock.');
  await says(ownerPage, '$1 suggested'); await fill(ownerPage, 'Diamond prices', ['12000', '8000']); await click(ownerPage, 'Save prices'); await says(ownerPage, 'Prices saved.');
  assert.deepEqual(balances(), [41_500, 30_000]);
  checks.push('The organizer buys 3 Diamonds for 28,500 Cash Chips and sets both prices');

  await open(playerPage, clubPage); await says(playerPage, 'Sold by Emerald host'); await says(playerPage, unused); await says(playerPage, 'Emerald host buys back at'); await says(playerPage, 'OpenPlayers provides the plug-in software.');
  await fill(playerPage, 'Request Diamonds', ['2']); await click(playerPage, 'Request Diamonds'); await says(playerPage, 'Request sent.');
  assert.deepEqual(balances(), [41_500, 30_000]);
  await click(ownerPage, 'Refresh Diamonds'); await says(ownerPage, 'Players who want to buy'); await shots(ownerPage, 'organizer', '.diamond-workspace', '/organiser?tab=transfers');
  await click(ownerPage, 'Approve'); await says(ownerPage, 'Diamonds and Cash Chips have moved.');
  assert.deepEqual(balances(), [65_500, 6_000]);
  checks.push('A player asks on the club page; approval moves 2 Diamonds and 24,000 Cash Chips');

  await click(playerPage, 'Refresh Diamonds'); await fill(playerPage, 'Offer Diamonds', ['1']); await click(playerPage, 'Offer Diamonds'); await says(playerPage, 'Offer sent.');
  await shots(playerPage, 'club', '.diamond-workspace', clubPage);
  await click(ownerPage, 'Refresh Diamonds'); await says(ownerPage, 'Players who want to sell back'); await click(ownerPage, 'Approve'); await says(ownerPage, 'Diamonds and Cash Chips have moved.');
  assert.deepEqual(balances(), [57_500, 14_000]);
  assert.deepEqual({ ...db.prepare('SELECT (SELECT balance FROM organizer_diamond_stock) stock,(SELECT balance FROM organizer_diamond_balances) held').get() }, { stock: 2, held: 1 });
  checks.push('The player sells one back for 8,000 Cash Chips; stock and balance add up to the 3 bought');

  await open(playerPage, '/cashier'); await says(playerPage, '1 Diamond', '.cashier-ledgers'); await says(playerPage, '14,000 Cash Chips', '.cashier-ledgers');
  assert.ok(await playerPage.$(`.cashier-ledgers a[href="#${clubPage}"]`), 'the Cashier links to the club');
  await playerPage.screenshot({ path: path.join(artifacts, 'cashier-balances.png') });
  await open(playerPage, '/marketplace'); await playerPage.waitForSelector(card); assert.equal(await playerPage.$('.diamond-workspace'), null);
  checks.push('The Cashier shows the balance and links to the club; the Marketplace sells no Diamonds');

  await open(ownerPage, '/marketplace'); await openCard(ownerPage); await click(ownerPage, 'Remove from my club', '.diamond-plugin'); await says(ownerPage, 'Stock and balances stay.', '.diamond-plugin');
  await open(playerPage, clubPage); await accountLoaded(playerPage); assert.equal(await playerPage.$('.diamond-workspace'), null);
  assert.equal(db.prepare('SELECT balance FROM organizer_diamond_balances').get().balance, 1);
  checks.push('Removing the plug-in hides trading and keeps the balances; every screen fits 320, 390 and 1280 px');
  assert.deepEqual(errors,[]);
  await writeFile(path.join(artifacts,'results.json'),JSON.stringify({checks,errors},null,2));
  console.log(JSON.stringify({checks,errors}));
  db.close();
} catch (error) {
  await currentPage?.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
  throw error;
} finally {
  await browser?.close();await web?.close();await srv?.stop();
  if(srv)await rm(srv.dataDir,{recursive:true,force:true});
}
