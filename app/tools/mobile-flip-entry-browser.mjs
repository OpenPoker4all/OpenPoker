import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { startServer } from '../server/test-helpers.js';

const evidence = new URL('../docs/evidence/', import.meta.url).pathname;
fs.mkdirSync(evidence, { recursive: true });
const server = await startServer({ env: { GGPOKER_FLIP_LIVE_ENABLED: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '600000' } });
const id = 'mobile-flip-'+process.pid;
const admin=await server.login('admin','admin123');
const created=await server.post('/api/admin/tournaments',{token:admin,body:{id,preset:'play_flip_go',name:'Mobile Flip Acceptance',buyin:100,fee:10,start_at:new Date(Date.now()+3600000).toISOString()}});
assert.equal(created.status,200,JSON.stringify(created.data));
const guest = await server.post('/api/auth/guest', { body: {} });
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, isMobile: true });
await page.goto(`${server.base}/#/tournaments?id=${id}`, { waitUntil: 'domcontentloaded' });
await page.evaluate((token) => { localStorage.setItem('ggpoker.token', token); localStorage.setItem('ggpoker.guest', '1'); sessionStorage.setItem('ggpoker.entered', '1'); }, guest.data.token);
await page.reload({ waitUntil: 'domcontentloaded' });
await new Promise(resolve => setTimeout(resolve, 1200));
const registerClicked = await page.evaluate(() => { const buttons = [...document.querySelectorAll('button')].filter(button => button.innerText.includes('Register')); const button = buttons.at(-1); button?.click(); return Boolean(button); });
if (!registerClicked) throw new Error('Scoped tournament detail did not expose Register');
await new Promise(resolve => setTimeout(resolve, 500));
await page.screenshot({ path: `${evidence}/mobile-flip-entry-dialog.png`, fullPage: true });
const dialog = await page.$('[aria-label="Choose Flip flights"]');
if (!dialog) throw new Error('Flip entry dialog did not open');
await page.evaluate(() => { const button = [...document.querySelectorAll('[aria-label="Choose Flip flights"] button')].find(item => item.innerText.startsWith('A')); button?.click(); const select = document.querySelector('[aria-label="Choose Flip flights"] select'); if (select) { select.value = '2'; select.dispatchEvent(new Event('change', { bubbles: true })); } });
// Cross Flight A's cutoff while the guest still has the dialog open.
const clockDb = new DatabaseSync(server.dataDir+'/ggpoker.db');
clockDb.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now()-60000).toISOString(),id);
clockDb.close();
await page.waitForFunction(() => {
  const buttons = [...document.querySelectorAll('[aria-label="Choose Flip flights"] button')];
  return buttons.find(b=>b.innerText.startsWith('A'))?.disabled &&
    buttons.find(b=>b.innerText.includes('Buy selected'))?.disabled;
}, {timeout:15000});
assert.equal(dbFor(server.dataDir,id,guest.data.user.id).length,0);
await page.evaluate(() => [...document.querySelectorAll('[aria-label="Choose Flip flights"] button')].find(b=>b.innerText.startsWith('B')).click());
await page.evaluate(() => [...document.querySelectorAll('[aria-label="Choose Flip flights"] button')].find(button => button.innerText.includes('Buy selected'))?.click());
await new Promise(resolve => setTimeout(resolve, 800));
const result = { balance: (await server.get('/api/me', { token: guest.data.token })).data.user.balance, receipts: dbFor(server.dataDir, id, guest.data.user.id) };
assert.equal(result.balance,guest.data.user.balance-22000);
assert.deepEqual(result.receipts.map(row=>({...row})),[{flight:2,stacks:2,amount:220}]);
console.log(JSON.stringify(result));
await page.screenshot({ path: `${evidence}/mobile-flip-entry-purchased.png`, fullPage: true });
await browser.close(); await server.stop();

function dbFor(dataDir, tournamentId, userId) { const db = new DatabaseSync(`${dataDir}/ggpoker.db`); try { return db.prepare("SELECT flight,COUNT(*) stacks,SUM(amount) amount FROM flip_play_entries WHERE tournament_id=? AND user_id=? GROUP BY flight").all(tournamentId, userId); } finally { db.close(); } }
