import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import {openFixtureDb} from '../server/test-helpers.js';
import {createFlipSessionStore} from '../server/flip-session.js';
const artifacts=path.resolve(process.env.ARTIFACTS_DIR||'artifacts/flip-entry');fs.mkdirSync(artifacts,{recursive:true});
const sandbox=await startSandbox({ signal: stopOnSignals() });let browser,db;
const request=async(route,token,body)=>{const response=await fetch(sandbox.api+route,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await response.json();assert.ok(response.ok,JSON.stringify(data));return data;};
try{
 const auth=await request('/api/auth/register',null,{login:'flightbrowser',nick:'Flight browser',password:'disposable-browser-pass'});
 const admin=await request('/api/auth/login',null,{login:'admin',password:sandbox.password});
 // Kept open to read receipts between steps; it waits for the sandbox server's writers.
 db=openFixtureDb(path.join(sandbox.directory,'data'));
 db.prepare('UPDATE users SET balance=4400*100 WHERE id=?').run(auth.user.id);
 const mac='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||(fs.existsSync(mac)?mac:execFileSync('which',['google-chrome'],{encoding:'utf8'}).trim()),headless:true,args:['--no-sandbox']});
 const errors=[];
 const editor=await browser.newPage();editor.on('pageerror',e=>errors.push(e.message));
 await editor.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},admin.token);
 await editor.setViewport({width:1280,height:1000});await editor.goto(sandbox.url+'/#/admin');
 await editor.waitForSelector('.admin-nav');
 await editor.waitForSelector('.ls-content:not([inert])');await editor.waitForSelector('.ls',{hidden:true});
 await editor.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
 await editor.evaluate(()=>[...document.querySelectorAll('.admin-nav button')].find(b=>b.textContent.includes('Tournaments')).click());
 await editor.waitForFunction(()=>[...document.querySelectorAll('.admin-main button')].some(b=>b.textContent.includes('Play Money Flip')));
 await editor.evaluate(()=>[...document.querySelectorAll('.admin-main button')].find(b=>b.textContent.includes('Play Money Flip')).click());
 await editor.waitForSelector('.admin-form');
 const setField=async(label,value)=>editor.evaluate((label,value)=>{const el=[...document.querySelectorAll('.admin-form .admin-label')].find(l=>l.textContent===label)?.parentElement.querySelector('input');if(!el)throw Error('Missing field '+label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));},label,value);
 await setField('Name','Multiple flight entry');await setField('Prize contribution per stack','100');await setField('Fee per stack','10');
 const labels=await editor.$$eval('.admin-form .admin-label',nodes=>nodes.map(n=>n.textContent));
 for(const absent of ['Status','Format','Game','Mode','Ticket / target'])assert.ok(!labels.includes(absent),'Fixed Flip rules are not editable '+absent);
 for(const width of [1280,390]){await editor.setViewport({width,height:1000});await editor.waitForSelector('.ls',{hidden:true});assert.ok(await editor.$eval('.modal',e=>e.scrollWidth<=e.clientWidth+1));await editor.screenshot({path:path.join(artifacts,`admin-entry-terms-${width}.png`),fullPage:true});}
 const [saved]=await Promise.all([editor.waitForResponse(r=>r.url().includes('/api/admin/tournaments')&&r.request().method()==='POST'),editor.locator('.modal-foot .btn-red').click()]);
 assert.equal(saved.status(),200);const event=await saved.json();
 const terms=db.prepare('SELECT buyin,fee FROM tournaments WHERE id=?').get(event.id);assert.equal(terms.buyin,100);assert.equal(terms.fee,10);
 await editor.close();
 for(const width of [390,320,1280]){
  const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},auth.token);
  await page.setViewport({width,height:900});await page.goto(sandbox.url+'/#/tournaments?id='+event.id);
  if(width<600){
   await page.waitForSelector('.me-row');
   const row=await page.$$eval('.me-row',rows=>rows.find(r=>r.textContent.includes('Multiple flight entry'))?.textContent);
   assert.ok(row?.includes('Buy-in: 110'),'Mobile Play Money row shows whole chips: '+row);
  }
  await page.waitForSelector('.ls',{hidden:true});await page.waitForSelector('.tl-btn.reg',{timeout:30000}).catch(async error=>{console.log('page errors',errors);console.log('missing registration',await page.evaluate(()=>({url:location.href,text:document.body.textContent.slice(-3000)})));throw error;});await page.click('.tl-btn.reg');
  // The lobby's booking dialog is public's flight picker (covered by verify-flip-booking-browser.mjs);
  // buy every flight at four stacks through the same register route it uses.
  await page.waitForFunction(()=>[...document.querySelectorAll('.tl-btn.reg')].some(b=>/Choose flights/.test(b.textContent)&&!b.disabled));
  const purchase=await request('/api/tournaments/'+event.id+'/register',auth.token,{flights:[1,2,3,4,5,6,7,8],stacks:4});
  assert.ok(purchase && !purchase.error,JSON.stringify(purchase));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND status='paid'").get(event.id).n,32);
  assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(auth.user.id).play_chips,880);
  const populated=await request('/api/tournaments/'+event.id,auth.token);
  assert.deepEqual(populated.tournament.flipEntries,{players:1,stacks:32,flightRegistrations:8,qualifiedPlayers:0,goQualifiers:null});
  await page.reload();await page.waitForSelector('.ls',{hidden:true});
  await page.waitForFunction(()=>[...document.querySelectorAll('.tl-info tr')].some(r=>r.querySelector('th')?.textContent==='Stack purchases'&&r.querySelector('td')?.textContent==='32'));
  const counts=await page.$$eval('.tl-info tr',rows=>Object.fromEntries(rows.map(r=>[r.querySelector('th')?.textContent,r.querySelector('td')?.textContent])));
  assert.equal(counts['Unique players'],'1');assert.equal(counts['Flight entries'],'8');
  await page.screenshot({path:path.join(artifacts,`purchased-counts-${width}.png`),fullPage:true});

  await request('/api/tournaments/'+event.id+'/unregister',auth.token,{});
  assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(auth.user.id).play_chips,4400);
  await page.close();
 }
 // Controlled qualified-state fixture; real bot settlement is covered separately.
 // The same player must keep a different carried stack in each flight.
 const store=createFlipSessionStore(db);
 db.prepare("UPDATE users SET country='RO' WHERE id=?").run(auth.user.id);
 for(const [flight,stacks] of [[1,4],[2,2]]){
  await request('/api/tournaments/'+event.id+'/register',auth.token,{flight,stacks});
  const session=store.create([{userId:auth.user.id,stack:stacks*1000}]);
  db.prepare('INSERT INTO flip_event_tables VALUES(?,?,?,?)').run(event.id,flight,1,session);
 }
 const beforeReading=db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(auth.user.id).play_chips;
 db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(event.id);
 const spectator=await request('/api/auth/guest',null,{});
 for(const width of [320,390,1280]){
  const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},spectator.token);
  await page.setViewport({width,height:900});await page.goto(sandbox.url+'/#/tournaments?id='+event.id);
  await page.waitForSelector('.ls',{hidden:true});await page.waitForSelector('.tl-btn.flight-results');await page.click('.tl-btn.flight-results');
  await page.waitForFunction(()=>document.querySelector('.flip-entry-dialog > label select')?.options.length===8);
  for(const [flight,chips] of [['1','4,000'],['2','2,000']]){
   await page.select('.flip-entry-dialog > label select',flight);
   await page.waitForFunction(chips=>document.querySelector('.flip-qualifier-list tbody td:last-child')?.textContent===chips,{},chips);
   assert.deepEqual(await page.$$eval('.flip-flight-summary .flip-qualifier-list tbody tr',rows=>rows.map(r=>[...r.cells].map(c=>c.textContent.trim()))),[['1','🇷🇴 Flight browser',chips]]);
   assert.ok(await page.$eval('.flip-entry-actions button',b=>b.disabled),'Inspecting a qualifier cannot buy the flight again');
   assert.ok(await page.$eval('.flip-entry-dialog',el=>el.scrollWidth<=el.clientWidth+1),'Qualifier list fits mobile width');
   await page.screenshot({path:path.join(artifacts,`qualified-flight-${flight}-${width}.png`),fullPage:true});
  }
  await page.click('.flip-entry-dialog details summary');
  assert.deepEqual(await page.$$eval('.flip-entry-dialog details tbody tr',rows=>rows.map(r=>[...r.cells].map(c=>c.textContent.trim()))),[['1','🇷🇴 Flight browser','6,000']]);
  await page.close();
 }
 assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(auth.user.id).play_chips,beforeReading,'Qualification display never credits wallet');
 for(const width of [390,1280]){
  const late=await request('/api/admin/tournaments',admin.token,{preset:'play_flip_go',id:'guest-late-'+width,name:'Guest late entry',buyin:100,fee:0,start_at:new Date(Date.now()+3600000).toISOString()});
  db.prepare("UPDATE tournaments SET status='running',start_at=? WHERE id=?").run(new Date(Date.now()-60000).toISOString(),late.id);
  const context=await browser.createBrowserContext();const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width,height:900});await page.goto(sandbox.url+'/#/tournaments?id='+late.id);
  const enter=await page.waitForSelector('.ls-content:not([inert]) :is(.login2-splash-guest,.login2-guest)',{visible:true});
  const [signup]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/auth/guest')&&r.request().method()==='POST'),enter.click()]);
  assert.equal(signup.status(),200);const guest=await signup.json();assert.ok(guest.user.is_guest);assert.equal(guest.user.balance,600000);
  await page.waitForSelector('.tl-btn.reg',{visible:true});
  await page.waitForFunction(()=>{const b=document.querySelector('.tl-btn.reg');if(!b)return false;const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))&&!document.documentElement.matches(':active-view-transition');});
  await page.locator('.tl-btn.reg').click();
  const dialog='[aria-label="Choose Flip flights"]';
  await page.waitForSelector(dialog,{visible:true});
  await page.waitForFunction(d=>document.querySelector(d+' .flip-booking-balance')?.textContent==='6,000',{},dialog);
  // Flight A has started; the first open later flight is bookable by a fresh guest.
  await page.waitForFunction(d=>[...document.querySelectorAll(d+' [aria-label="Flip flights"] button')].some(b=>!b.disabled),{},dialog);
  await page.$$eval(dialog+' [aria-label="Flip flights"] button',buttons=>buttons.find(b=>!b.disabled).click());
  await page.$$eval(dialog+' .flip-booking-stacks button',buttons=>buttons.find(b=>b.textContent==='5').click());
  const buy=await page.waitForFunction(d=>[...document.querySelectorAll(d+' button')].find(b=>b.classList.contains('flip-booking-buy')&&!b.disabled),{},dialog);
  await page.screenshot({path:path.join(artifacts,`guest-late-entry-${width}.png`),fullPage:true});
  const [bought]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/'+late.id+'/register')&&r.request().method()==='POST'),buy.evaluate(b=>b.click())]);
  assert.equal(bought.status(),200,JSON.stringify(await bought.json()));
  const current=(await request('/api/me',guest.token)).user;
  assert.equal(current.balance,550000);assert.equal(current.play_chips,5500);
  const receipts=db.prepare('SELECT stack_no,flight,reference,amount,status FROM flip_play_entries WHERE tournament_id=? AND user_id=? ORDER BY stack_no').all(late.id,guest.user.id);
  assert.deepEqual(receipts.map(r=>[r.stack_no,r.flight,r.amount,r.status]),[1,2,3,4,5].map(n=>[n,2,100,'paid']));
  assert.equal(new Set(receipts.map(r=>r.reference)).size,5);
  const debits=db.prepare("SELECT reference,user_id,currency,amount,balance_after FROM transactions WHERE tournament_id=? AND kind='tourney_buyin' ORDER BY id").all(late.id);
  assert.deepEqual(debits.map(d=>[d.reference,d.user_id,d.currency,d.amount,d.balance_after]),
    receipts.map((r,i)=>[r.reference,guest.user.id,'PLAY',-100,5900-i*100]));
  await context.close();
 }
 assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,widths:[390,320,1280],stacksPerFlight:4,flights:8,totalCharged:3520,fullRefund:3520,qualifierFlights:{1:4000,2:2000},guestLateEntryWidths:[390,1280]}));
}finally{await browser?.close();db?.close();await sandbox.close();}
