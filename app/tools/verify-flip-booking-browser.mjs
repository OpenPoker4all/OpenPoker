import assert from 'node:assert/strict';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import {openFixtureDb,startServer} from '../server/test-helpers.js';

const srv=await startServer({env:{GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});
const db=openFixtureDb(srv.dataDir);
let browser;
try {
  const id='browser-booking', name='Flight booking acceptance';
  const admin=await srv.login('admin','admin123');
  assert.equal((await srv.post('/api/admin/tournaments',{token:admin,body:{id,preset:'play_flip_go',name,buyin:100,fee:10,start_at:new Date(Date.now()+3600000).toISOString()}})).status,200);
  const guest=(await srv.post('/api/auth/guest',{body:{}})).data;
  browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>fs.existsSync(p)),args:['--no-sandbox']});
  const fresh=await browser.newPage();
  await fresh.setViewport({width:390,height:844,isMobile:true});
  let releaseFlights;
  const delayedFlights=new Promise(resolve=>{releaseFlights=resolve;});
  await fresh.setRequestInterception(true);
  fresh.on('request',async request=>{
    if(new URL(request.url()).pathname.endsWith('/flip-flights'))await delayedFlights;
    await request.continue();
  });
  await fresh.goto(srv.base+'/#/tournaments?id='+id);
  await fresh.waitForSelector('.login2-splash-guest',{visible:true});
  await fresh.$eval('.login2-splash-guest',button=>button.click());
  await fresh.waitForFunction(()=>[...document.querySelectorAll('.tl-info tr')].some(row=>row.querySelector('th')?.textContent==='Buy-in' && row.querySelector('td')?.textContent==='100 + 10'));
  assert.match(await fresh.$eval('.tl-rules',n=>n.textContent),/In every Flip hand/);
  assert.match(await fresh.$eval('.tl-info',n=>n.textContent),/Every hand all-in/);
  await fresh.waitForFunction(()=>[...document.querySelectorAll('.tl-btn.reg')].some(b=>b.disabled && b.textContent==='Checking available flights…'));
  releaseFlights();
  await fresh.waitForSelector('[aria-label="About Blind Levels"]',{visible:true});
  await fresh.$eval('[aria-label="About Blind Levels"]',button=>button.click());
  assert.match(await fresh.$eval('[role="tooltip"]',n=>n.textContent),/each player posts the ante/);
  await fresh.$eval('[role="tooltip"] [aria-label="Close"]',button=>button.click());
  const cutoff=await fresh.$$eval('.tl-info tr',rows=>rows.find(r=>r.querySelector('th')?.textContent?.startsWith('Late Reg.'))?.querySelector('td')?.textContent);
  assert.match(cutoff,/^Until /);
  assert.doesNotMatch(cutoff,/null|undefined|Level/i);
  const register=await fresh.waitForFunction(()=>[...document.querySelectorAll('button')].find(b=>b.innerText.includes('Choose flights')&&!b.disabled));
  await register.evaluate(button=>button.click());
  await fresh.waitForSelector('[aria-label="Choose Flip flights"]',{visible:true});
  assert.equal(new URL(fresh.url()).hash,'#/tournaments?id='+id);
  // Supply two qualified stacks for the same player, keeping the real booking flow above.
  fresh.removeAllListeners('request');
  fresh.on('request',req=>{
    if(new URL(req.url()).pathname.endsWith('/flip-flights'))return req.respond({contentType:'application/json',body:JSON.stringify({flights:[1,2].map((flight,i)=>({flight,open:false,stacks:0,qualifiedPlayers:[{id:73,nick:'Repeat qualifier',chips:i?2000:4000},...Array.from({length:40},(_,n)=>({id:100+n,nick:'Qualifier '+n,chips:1000}))]}))})});
    return req.continue();
  });
  const field='table[aria-label="Combined qualifying stacks"]';
  await fresh.waitForSelector(field);
  await fresh.$eval(field,t=>{t.closest('details').open=true;});
  for(const width of [320,390]){
    await fresh.setViewport({width,height:844,isMobile:true});
    assert.deepEqual(await fresh.$$eval(field+' tbody tr',rows=>rows.filter(r=>r.cells[0].textContent==='Repeat qualifier').map(r=>[...r.cells].map(c=>c.textContent))),[['Repeat qualifier','6,000']]);
    assert.ok(await fresh.$eval(field,t=>{const card=t.closest('.flip-booking');return card.scrollHeight>card.clientHeight && card.getBoundingClientRect().bottom<=innerHeight && getComputedStyle(card).overflowY==='auto';}), 'long qualifier field must scroll inside the viewport');
    assert.ok(await fresh.$eval(field,t=>{const r=t.getBoundingClientRect();return r.width>0 && r.left>=0 && r.right<=innerWidth;}));
  }
  await fresh.close();
  const page=await browser.newPage();
  await page.emulateMediaFeatures([{name:"prefers-reduced-motion",value:"reduce"}]);
  await page.setViewport({width:1440,height:960});
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');sessionStorage.setItem('openplayers.intro-seen','1');},guest.token);
  const click=async(selector,label)=>{
    console.log("Selecting",label);
    const node=await page.waitForFunction((s,l)=>[...document.querySelectorAll(s)].find(e=>e.textContent.includes(l)&&!e.disabled&&e.getClientRects().length),{},selector,label);
    await node.asElement().scrollIntoView();
    await page.waitForFunction(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));},{},node);
    await node.asElement().click();
  };
  const buy=async(letter)=>{
    const dialog='[aria-label="Choose Flip flights"]';
    await click(dialog+' .flip-flight[data-flight="'+letter+'"]','');
    const reply=page.waitForResponse(r=>r.url().endsWith('/'+id+'/register')&&r.request().method()==='POST');
    await click(dialog+' .flip-booking-buy','Buy');assert.equal((await reply).status(),200);
  };
  await page.goto(srv.base+'/#/tournaments');
  await click('.tref-row',name);
  assert.equal(await page.$eval('.tref-row.on .tref-buyin',e=>e.textContent),'110');
  await click('.tref-btn.primary','Register');
  await page.waitForFunction(b=>document.querySelector('[aria-label="Choose Flip flights"] .flip-booking-balance')?.textContent===b,{},(guest.user.balance/100).toLocaleString('en-US'));
  await buy('A');
  db.prepare("UPDATE tournaments SET status='running',start_at=? WHERE id=?").run(new Date(Date.now()-60000).toISOString(),id);
  await page.setViewport({width:390,height:844});
  await page.goto(srv.base+'/#/tournaments?id='+id);await page.reload();
  await click('.tl-btn','Enter another flight');
  await buy('H');
  const readonly=await browser.createBrowserContext();
  const spectator=await readonly.newPage();
  await spectator.evaluateOnNewDocument(()=>{sessionStorage.setItem('ggpoker.entered','1');sessionStorage.setItem('openplayers.intro-seen','1');localStorage.setItem('ggpoker.guest','1');localStorage.setItem('ggpoker.welcomeSeen','1');});
  let unauthorizedWatch=false;spectator.on('request',req=>{if(req.url().endsWith('/watch'))unauthorizedWatch=true;});
  await spectator.goto(srv.base+'/#/tournaments?id='+id);
  await spectator.waitForSelector('.tl-actions .ghost',{visible:true});
  await spectator.$eval('.tl-actions .ghost',button=>{if(button.textContent!=='Sign in to watch')throw Error(button.textContent);button.click();});
  await spectator.waitForFunction(()=>location.hash.startsWith('#/login?'));
  assert.equal(new URLSearchParams(new URL(spectator.url()).hash.split('?')[1]).get('id'),id);
  assert.equal(unauthorizedWatch,false);
  await spectator.waitForSelector('.login2-splash-guest,.login2-guest',{visible:true});
  await spectator.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.offsetWidth&&b.textContent==='Play as guest').click());
  await spectator.waitForFunction(id=>location.hash==='#/tournaments?id='+id,{},id);
  await readonly.close();
  const receipts=db.prepare("SELECT flight,amount FROM flip_play_entries WHERE tournament_id=? AND user_id=? ORDER BY flight").all(id,guest.user.id);
  assert.deepEqual(receipts.map(r=>[r.flight,r.amount]),[[1,110],[8,110]]);
  assert.equal((await srv.get('/api/me',{token:guest.token})).data.user.balance,guest.user.balance-22000);
  console.log('Desktop A and mobile late H bookings reconciled to two 110 PLAY receipts.');
} finally {await browser?.close();db.close();await srv.stop();}
