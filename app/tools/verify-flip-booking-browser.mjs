import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import puppeteer from 'puppeteer-core';
import {startServer} from '../server/test-helpers.js';

const srv=await startServer({env:{GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});
const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
let browser;
try {
  const id='browser-booking', name='Flight booking acceptance';
  const admin=await srv.login('admin','admin123');
  assert.equal((await srv.post('/api/admin/tournaments',{token:admin,body:{id,preset:'play_flip_go',name,buyin:100,fee:10,start_at:new Date(Date.now()+3600000).toISOString()}})).status,200);
  const guest=(await srv.post('/api/auth/guest',{body:{}})).data;
  browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>fs.existsSync(p)),args:['--no-sandbox']});
  const fresh=await browser.newPage();
  await fresh.setViewport({width:390,height:844,isMobile:true});
  await fresh.goto(srv.base+'/#/tournaments?id='+id);
  await fresh.waitForSelector('.login2-splash-guest',{visible:true});
  await fresh.$eval('.login2-splash-guest',button=>button.click());
  await fresh.waitForFunction(()=>[...document.querySelectorAll('.tl-info tr')].some(row=>row.querySelector('th')?.textContent==='Buy-in' && row.querySelector('td')?.textContent==='100 + 10'));
  const register=await fresh.waitForFunction(()=>[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Choose flights')&&!b.disabled));
  await register.evaluate(button=>button.click());
  await fresh.waitForSelector('[aria-label="Choose Flip flights"]',{visible:true});
  assert.equal(new URL(fresh.url()).hash,'#/tournaments?id='+id);
  await fresh.close();
  const page=await browser.newPage();
  await page.emulateMediaFeatures([{name:"prefers-reduced-motion",value:"reduce"}]);
  await page.setViewport({width:1440,height:960});
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},guest.token);
  const click=async(selector,label)=>{
    console.log("Selecting",label);
    const node=await page.waitForFunction((s,l)=>[...document.querySelectorAll(s)].find(e=>e.textContent.includes(l)&&!e.disabled&&e.getClientRects().length),{},selector,label);
    await node.asElement().scrollIntoView();
    await page.waitForFunction(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));},{},node);
    await node.asElement().click();
  };
  const buy=async(letter)=>{
    const dialog='[aria-label="Choose Flip flights"]';
    await click(dialog+' [aria-pressed]',letter+' ·');
    const reply=page.waitForResponse(r=>r.url().endsWith('/'+id+'/register')&&r.request().method()==='POST');
    await click(dialog+' button','Buy selected');assert.equal((await reply).status(),200);
  };
  await page.goto(srv.base+'/#/tournaments');
  await click('.tref-row',name);
  assert.equal(await page.$eval('.tref-row.on .tref-buyin',e=>e.textContent),'110');
  await click('.tref-btn.primary','Register');
  await page.waitForFunction(b=>document.querySelector('[aria-label="Choose Flip flights"]')?.textContent.includes('balance '+b),{},(guest.user.balance/100).toLocaleString('en-US'));
  await buy('A');
  db.prepare("UPDATE tournaments SET status='running',start_at=? WHERE id=?").run(new Date(Date.now()-60000).toISOString(),id);
  await page.setViewport({width:390,height:844});
  await page.goto(srv.base+'/#/tournaments?id='+id);await page.reload();
  await click('.tl-btn','Enter another flight');
  await buy('H');
  const receipts=db.prepare("SELECT flight,amount FROM flip_play_entries WHERE tournament_id=? AND user_id=? ORDER BY flight").all(id,guest.user.id);
  assert.deepEqual(receipts.map(r=>[r.flight,r.amount]),[[1,110],[8,110]]);
  assert.equal((await srv.get('/api/me',{token:guest.token})).data.user.balance,guest.user.balance-22000);
  console.log('Desktop A and mobile late H bookings reconciled to two 110 PLAY receipts.');
} finally {await browser?.close();db.close();await srv.stop();}
