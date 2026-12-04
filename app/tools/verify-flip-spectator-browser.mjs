import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import puppeteer from 'puppeteer-core';
import {startServer,sleep} from '../server/test-helpers.js';
const srv=await startServer({env:{DANGG_PLAY_ROTATION:'1',GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}});
const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');let browser;
try {
  const guest=(await srv.post('/api/auth/guest',{body:{}})).data;
  for(let n=0;n<50&&!db.prepare('select id from play_rotation_slots limit 1').get();n++)await sleep(100);
  const {id}=db.prepare('select id from play_rotation_slots order by start_at limit 1 offset 2').get();
  browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>fs.existsSync(p)),args:['--no-sandbox']});
  const page=await browser.newPage();await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},guest.token);
  db.exec('BEGIN IMMEDIATE');
  const due=new Date().toISOString();
  for(const name of ['tournaments','play_rotation_slots'])db.prepare('update '+name+' set start_at=? where id=?').run(due,id);
  db.exec('COMMIT');
  for(let n=0;n<100&&!db.prepare('select session from flip_event_tables where event=?').get(id);n++)await sleep(100);
  await page.goto(srv.base+'/#/tournaments?id='+id);
  const watch=await page.waitForFunction(()=>[...document.querySelectorAll('.tl-btn')].find(e=>e.textContent.trim()==='Watch'));
  await watch.asElement().scrollIntoView();
  await page.waitForFunction(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));},{},watch);
  await watch.asElement().click();
  await page.waitForSelector('[aria-label="Watch Flip Stage"] .flip-table-scene',{visible:true});
  assert.equal(await page.$$eval('[aria-label="Watch Flip Stage"] button',bs=>bs.filter(b=>b.textContent.includes('Discard')).length),0);
  assert.match(await page.$eval('[aria-label="Watch Flip Stage"]',e=>e.textContent),/Tournament Bot/);
  if(process.env.FLIP_SPECTATOR_CAPTURE)await page.screenshot({path:process.env.FLIP_SPECTATOR_CAPTURE});
  const selected=()=>page.$eval('[aria-label="Flip table"]',s=>s.selectedOptions[0]?.textContent);
  assert.match(await selected(),/Flight A/);
  const a=db.prepare('select session from flip_event_tables where event=? and flight=1').get(id).session;
  // Advance discard deadlines only in this throwaway event; the scheduler still deals and settles.
  const expire=db.prepare("update flip_sessions set deadline=?,discard_opens_at=? where id=? and state='discard'");
  for(let n=0;n<100;n++){
    if(db.prepare('select state from flip_sessions where id=?').get(a).state==='finalized')break;
    const past=new Date(Date.now()-1000).toISOString();expire.run(past,past,a);await sleep(150);
  }
  await page.waitForFunction(()=>document.querySelector('[aria-label="Watch Flip Stage"]')?.textContent.includes('Between flights'));
  assert.ok(db.prepare("select count(*) n from hands where tournament_id=? and table_id=?").get(id,'flip:'+a).n>0);
  db.prepare('update tournaments set start_at=? where id=?').run(new Date(Date.now()-600001).toISOString(),id);
  await page.waitForFunction(()=>document.querySelector('[aria-label="Flip table"]')?.selectedOptions[0]?.textContent.includes('Flight B'));
  assert.match(await page.$eval('[aria-label="Watch Flip Stage"]',e=>e.textContent),/Choosing discards/);
  console.log('Same spectator dialog showed the between-flights wait, then followed funded Flight B.');
  const funded=db.prepare('select flight,session from flip_event_tables where event=? order by flight');
  db.prepare('update tournaments set start_at=? where id=?').run(new Date(Date.now()-3600001).toISOString(),id);
  for(let n=0;n<100;n++){
    if(db.prepare('select stage from flip_event_state where event=?').get(id).stage==='go')break;
    const past=new Date(Date.now()-1000).toISOString();for(const {session} of funded.all(id))expire.run(past,past,session);await sleep(150);
  }
  assert.deepEqual(funded.all(id).map(row=>row.flight),[1,2,3,5,7,8]);
  const go=await page.waitForFunction(()=>[...document.querySelectorAll('[aria-label="Watch Flip Stage"] button')].find(e=>e.textContent==='Watch Go Stage'));
  await go.asElement().scrollIntoView();await go.asElement().click();
  await page.waitForFunction(id=>location.hash.includes('/table/tourney-'+id)&&location.hash.includes('observe=1'),{},id);
  await page.waitForFunction(()=>document.body.innerText.includes('Tournament Bot'));
  await page.waitForSelector('.stage-portrait .tt-hud', {visible:true});
  const hud = await page.$eval('.stage-portrait .tt-hud', e => ({text:e.innerText, top:e.getBoundingClientRect().top, bottom:e.getBoundingClientRect().bottom, height:innerHeight}));
  assert.match(hud.text,/Blinds/i);
  assert.match(hud.text,/1,200 chips/);
  assert.doesNotMatch(hud.text,/\$/);
  assert.ok(hud.top >= 0 && hud.bottom <= hud.height, JSON.stringify(hud));
  if(process.env.GO_CLOCK_CAPTURE) await page.screenshot({path:process.env.GO_CLOCK_CAPTURE});
  console.log('Mobile Go HUD:', hud);
  const viewerId=guest.user.id;
  assert.equal(db.prepare('select count(*) n from tourney_regs where tournament_id=? and user_id=?').get(id,viewerId).n,0);
  assert.equal(db.prepare('select count(*) n from transactions where tournament_id=? and user_id=?').get(id,viewerId).n,0);
  console.log('Go rendered in observer mode without registration or wallet transactions.');
  console.log('390px mobile guest watched a funded Flip table without player controls.');
} finally {await browser?.close();db.close();await srv.stop();}
